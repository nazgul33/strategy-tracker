import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { IbSplitBlockLine, IbSplitHoldView } from '@st/telegram/ib'
import { withRunLock } from '../run-lock'
import { assumption } from './assumed'
import { assumedForPlan } from './assumed-views'
import { ensureCycle } from './cycles'
import { logRow } from './day-log'
import { expectedSplitFor } from './expected-split'
import type { IbLoadRepos } from './load'
import type { IbHoldEvidence, IbRunRow } from './repo-types'
import { splitBlockFor, type IbSplitBlock } from './split-block'
import { assumedSplitViews, splitMismatchViews } from './split-views'
import { planView } from './view'

export { explainsHold } from './split-hold-rule'

/** One `paused` row for the run's plan of `today` (read with no stored reference, so it holds no jump block); call inside the run lock. */
export async function logPaused(repos: IbLoadRepos, run: IbRunRow, today: ISODate): Promise<void> {
  const { parts, cycle, morning, waiting } = await ensureCycle(run, repos, today)
  const assumed = assumedForPlan(assumption(parts, cycle), today)
  const expectedSplit = await expectedSplitFor(parts, repos, today)
  const plan = planView({
    run, cycle, morning, storedRef: null, date: today, waiting, assumedSplits: assumedSplitViews(parts, cycle), ...assumed, expectedSplit,
    splitBlock: splitBlockFor(parts, null, morning, today, today), splitMismatches: splitMismatchViews(parts, cycle),
  })
  await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
}

/** Pauses the run for a suspected split: status, an open hold from today with the evidence, a paused log row. Null when the run is not active any more. */
export function pauseForSplit(repos: IbLoadRepos, id: number, today: ISODate, evidence: IbHoldEvidence): Promise<IbRunRow | null> {
  return withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'active') return null
    await repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
    await repos.ibHoldRepo.insert({ runId: id, fromDate: today, toDate: null, reason: 'split-suspected', ...evidence })
    await logPaused(repos, { ...run, status: 'paused', holdReason: 'split-suspected' }, today)
    return run
  })
}

/**
 * Pauses a run for a pre-market jump (decision 5): `pauseForSplit` with the `premarket` evidence, the last close and the day's pre-market price.
 * Answers the run as it was and the view of the hold message (`renderIbSplitHold`), or null when the run is not active any more. Takes the run
 * lock itself, so call it outside it.
 */
export async function pauseForJump(
  repos: IbLoadRepos, id: number, today: ISODate, block: Extract<IbSplitBlock, { kind: 'jump' }>,
): Promise<{ run: IbRunRow; view: IbSplitHoldView } | null> {
  const run = await pauseForSplit(repos, id, today, { splitTrigger: 'premarket', priceBefore: block.lastClose, priceAfter: block.price })
  if (!run) return null
  const view: IbSplitHoldView = {
    runId: run.id, name: run.name, ticker: run.ticker, prevDate: prevTradingDay(today), prevClose: block.lastClose, lastDate: today, lastClose: block.price,
    trigger: 'premarket',
  }
  return { run, view }
}

/** What a skipped day's message says about a merge or books block (null for a jump, which pauses the run instead of skipping the day). */
export function splitBlockLine(block: IbSplitBlock | null): IbSplitBlockLine | null {
  if (block?.kind === 'merge') return { kind: 'merge', ownerOn: block.ownerOn, providerOn: block.providerOn, num: block.ratioNum, den: block.ratioDen }
  if (block?.kind === 'books') return { kind: 'books', effectiveOn: block.effectiveOn, num: block.ratioNum, den: block.ratioDen }
  return null
}
