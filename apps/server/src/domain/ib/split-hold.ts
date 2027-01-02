import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { splitBand } from '@st/strategies/infinite-buying'
import type { IbSplitBlockLine, IbSplitHoldView } from '@st/telegram/ib'
import { withRunLock } from '../run-lock'
import { markCancelledLocked, type IbCancelLogged } from './cancel-day'
import { logRow } from './day-log'
import type { IbLoadRepos } from './load'
import { readDay } from './plan-input'
import type { IbHoldEvidence, IbRunRow } from './repo-types'
import type { SplitEventWrite } from '../run-split-types'
import { splitBlockFor, type IbSplitBlock } from './split-block'
import { holdSplitOn } from './split-hold-rule'
import { openDays, planFor } from './view'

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

/** The event that goes with the pause: closes that are missing are `missing`, every other evidence is a `jump` with the two prices it saw. */
function eventOf(runId: number, today: ISODate, at: number, evidence: IbHoldEvidence): SplitEventWrite {
  const { splitTrigger, priceBefore: before, priceAfter: after } = evidence
  const effectiveOn = holdSplitOn({ fromDate: today, splitTrigger })
  const band = before === null || after === null ? null : splitBand(before, after)
  const seen = band === null ? null : { before: before!, beforeOn: prevTradingDay(effectiveOn), after: after!, afterOn: effectiveOn, afterAt: null, ...band }
  return {
    runId, effectiveOn, found: splitTrigger === 'missing' ? 'missing' : 'jump', numerator: null, denominator: null, seen, was: 'active',
    hadFills: false, at, ibHold: { from: today, as: evidence },
  }
}

/**
 * Pauses the run for a suspected split: its split event with status, cause and an open hold from today with the evidence, and a paused log row.
 * The event is written in one write with the cancel of the orders fixed for today (`markCancelledLocked`), so that no run is paused with orders
 * nobody is told to cancel. `at` (epoch seconds) is the event's `openedAt`.
 * Null when the run is not active any more; else the run as it was and what the cancel logged (null: nothing was cancelled), whose send turn
 * the caller ends.
 */
export function pauseForSplit(
  repos: IbLoadRepos, id: number, today: ISODate, evidence: IbHoldEvidence, at = Math.floor(Date.now() / 1000),
): Promise<{ run: IbRunRow; logged: IbCancelLogged | null } | null> {
  return withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'active') return null
    const event = eventOf(id, today, at, evidence)
    const logged = await markCancelledLocked(repos, id, today, { cause: 'split', splitOn: event.effectiveOn }, undefined, { event })
    try {
      await logPaused(repos, { ...run, status: 'paused', pauseCause: 'split' }, today)
    } catch (e) {
      // No sender gets the turn: it is let go, and the row is left for the passes.
      if (logged?.turn) {
        logged.turn.done()
        await repos.ibDayLogRepo.setDelivery(logged.logId, 'none')
      }
      throw e
    }
    return { run, logged }
  })
}

/**
 * Pauses a run for a price of today that jumped like a split (decision 5): `pauseForSplit` with the `premarket` evidence, the last close and the
 * day's stored price, a pre-market or a regular-session one.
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
