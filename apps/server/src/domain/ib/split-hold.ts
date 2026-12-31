import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { IbSplitBlockLine, IbSplitHoldView } from '@st/telegram/ib'
import { withRunLock } from '../run-lock'
import { markCancelledLocked, type IbCancelLogged } from './cancel-day'
import { logRow } from './day-log'
import type { IbLoadRepos } from './load'
import { readDay } from './plan-input'
import type { IbHoldEvidence, IbHoldRow, IbRunRepo, IbRunRow } from './repo-types'
import { splitBlockFor, type IbSplitBlock } from './split-block'
import { explainsHold, openSplitHold } from './split-hold-rule'
import { openDays, planFor } from './view'

export { explainsHold } from './split-hold-rule'

/**
 * Ends the run's open `split-suspected` hold on `closeOn` and makes the run active again, when the split dated `day` explains the hold
 * (`explainsHold`). Answers the hold, or null when the run has none or the split does not explain it. Takes no lock: the caller holds the
 * run's (the wire step its own, the owner's split the ticker locks) and has read that the run is paused with that hold reason. Not
 * `releaseSplitHold`: it gates on `coversHold`, which refuses a day strictly inside this window, and it needs `IbReadDeps`.
 * One log line says by what: `source` and `context` (the run and the split).
 */
export async function releaseExplainedHold(
  repos: Pick<IbLoadRepos, 'ibHoldRepo'> & { ibRunRepo: Pick<IbRunRepo, 'updateStatus'> },
  runId: number, day: ISODate, closeOn: ISODate, source: string, context: Record<string, unknown>,
): Promise<IbHoldRow | null> {
  const hold = openSplitHold(await repos.ibHoldRepo.listForRun(runId))
  if (hold === null || !explainsHold(hold, day)) return null
  await repos.ibHoldRepo.closeOpen(runId, closeOn)
  await repos.ibRunRepo.updateStatus(runId, 'active', null)
  console.log(`ib split hold released by ${source}:`, context)
  return hold
}

/**
 * One `paused` row for the run's plan of `today` (read with no stored reference, so it holds no jump block); call inside the run lock.
 * Answers the open assumed days of the cycle it read (`openDays`, the count `/status` shows).
 */
export async function logPaused(repos: IbLoadRepos, run: IbRunRow, today: ISODate): Promise<number> {
  const { parts, cycle, morning, waiting, days, expectedSplit } = await readDay(repos, run, today)
  const plan = planFor(parts, cycle, morning, {
    storedRef: null, date: today, waiting, expectedSplit, splitBlock: splitBlockFor(parts, null, morning, today, today), assumed: { days, on: today },
  })
  await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
  return openDays(days)
}

/**
 * Pauses the run for a suspected split: status, an open hold from today with the evidence, a paused log row. With orders fixed for today the day
 * is cancelled in the same lock section (`markCancelledLocked`), so that no run stays paused with orders nobody was told to cancel. Null when the
 * run is not active any more; else the run as it was and what the cancel logged (null: nothing was cancelled), whose send turn the caller ends.
 */
export function pauseForSplit(
  repos: IbLoadRepos, id: number, today: ISODate, evidence: IbHoldEvidence,
): Promise<{ run: IbRunRow; logged: IbCancelLogged | null } | null> {
  return withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'active') return null
    await repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
    await repos.ibHoldRepo.insert({ runId: id, fromDate: today, toDate: null, reason: 'split-suspected', ...evidence })
    const logged = await markCancelledLocked(repos, id, today, { cause: 'split', splitOn: today })
    try {
      await logPaused(repos, { ...run, status: 'paused', holdReason: 'split-suspected' }, today)
    } catch (e) {
      // No sender gets the turn: it is let go, and the row is left for the passes.
      if (logged !== null) {
        logged.turn.done()
        await repos.ibDayLogRepo.setDelivery(logged.logId, 'none')
      }
      throw e
    }
    return { run, logged }
  })
}

/**
 * Pauses a run for a pre-market jump (decision 5): `pauseForSplit` with the `premarket` evidence, the last close and the day's pre-market price.
 * Answers `pauseForSplit`'s with the view of the hold message (`renderIbSplitHold`), or null when the run is not active any more. Takes the run
 * lock itself, so call it outside it.
 */
export async function pauseForJump(
  repos: IbLoadRepos, id: number, today: ISODate, block: Extract<IbSplitBlock, { kind: 'jump' }>,
): Promise<{ run: IbRunRow; view: IbSplitHoldView; logged: IbCancelLogged | null } | null> {
  const paused = await pauseForSplit(repos, id, today, { splitTrigger: 'premarket', priceBefore: block.lastClose, priceAfter: block.price })
  if (!paused) return null
  const { run, logged } = paused
  const view: IbSplitHoldView = {
    runId: run.id, name: run.name, ticker: run.ticker, prevDate: prevTradingDay(today), prevClose: block.lastClose, lastDate: today, lastClose: block.price,
    trigger: 'premarket',
  }
  return { run, view, logged }
}

/** What a skipped day's message says about a merge or books block (null for a jump, which pauses the run instead of skipping the day). */
export function splitBlockLine(block: IbSplitBlock | null): IbSplitBlockLine | null {
  if (block?.kind === 'merge') return { kind: 'merge', ownerOn: block.ownerOn, providerOn: block.providerOn, num: block.ratioNum, den: block.ratioDen }
  if (block?.kind === 'books') return { kind: 'books', effectiveOn: block.effectiveOn, num: block.ratioNum, den: block.ratioDen }
  return null
}
