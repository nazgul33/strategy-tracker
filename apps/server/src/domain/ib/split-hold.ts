import type { ISODate } from '@st/core'
import type { IbSplitBlockLine } from '@st/telegram/ib'
import { logRow } from './day-log'
import type { IbLoadRepos } from './load'
import { readDay } from './plan-input'
import type { IbRunRow } from './repo-types'
import { splitBlockFor, type IbSplitBlock } from './split-block'
import { openDays, planFor } from './view'

/**
 * One `paused` row for the run's plan of `today` (read with no stored reference, so it holds no jump block); call inside the run lock.
 * Answers the open assumed days of the cycle it read (`openDays`, the count `/status` shows).
 */
export async function logPaused(repos: IbLoadRepos, run: IbRunRow, today: ISODate): Promise<number> {
  const { parts, cycle, morning, waiting, days, expectedSplit } = await readDay(repos, run, today)
  const plan = planFor(parts, cycle, morning, {
    storedRef: null, date: today, waiting, expectedSplit, splitBlock: splitBlockFor(parts, null, today, today), assumed: { days, on: today },
  })
  await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
  return openDays(days)
}

/** What a skipped day's message says about a merge or books block (null for a jump, which pauses the run instead of skipping the day). */
export function splitBlockLine(block: IbSplitBlock | null): IbSplitBlockLine | null {
  if (block?.kind === 'merge') return { kind: 'merge', ownerOn: block.ownerOn, providerOn: block.providerOn, num: block.ratioNum, den: block.ratioDen }
  if (block?.kind === 'books') return { kind: 'books', effectiveOn: block.effectiveOn, num: block.ratioNum, den: block.ratioDen }
  return null
}
