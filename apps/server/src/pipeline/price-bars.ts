import { dayInfo, type ISODate } from '@st/calendar'
import type { BarSize } from '@st/market-data/intraday'
import { simBarTickers } from '../domain/bar-tickers'
import type { BarSource, PriceBarRepo } from '../domain/repo-types'
import type { CollectDeps, CollectOutcome, CollectRange } from '../market/price-bars'
import { resendAfterCandles } from '../wire/ib-after-candles'
import { referenceAfterCandles } from '../wire/ib-premarket'
import { notifyIbTakeProfit } from '../wire/ib-take-profit-notice'
import { notifyPriceBars } from '../wire/price-bars-notice'
import { notifySplitDecisions } from '../wire/split-decisions-notice'
import { tickerList, withStoredRuns } from './bar-ticker-list'
import type { DayDeps } from './day'
import { nyNow } from './evening-closes'
import { unmarkForLateEntry } from './price-bars-late'

export { tickerList, type TickerList } from './bar-ticker-list'

export interface PriceBarsDeps {
  /** `onGained`: handed to the collector (`CollectDeps.onGained`) for this call only. */
  collect: (ticker: string, size: BarSize, range: CollectRange, onGained?: (ticker: string, dates: ISODate[]) => void) => Promise<CollectOutcome>
  repo: PriceBarRepo
  /** The calendar entries the collector looks for (`CollectDeps.calendarFactors`); absent: no late-entry step. */
  calendarFactors?: CollectDeps['calendarFactors']
  /** The owner's list (settings key `barTickers`); a throw counts as an empty list. */
  ownerTickers: () => Promise<string[]>
  /** The settings table: the day of the last candle notice (`barNoticeDay`) is kept there. */
  settings: { getAll(): Promise<Record<string, string>>; set(key: string, value: string): Promise<void> }
  /** The step after the collector's messages (`notifyIbTakeProfit` when absent); a test injects another to see what a failing one changes. `stillCurrent`: false once the job run was taken over. */
  takeProfit?: (deps: DayDeps, stillCurrent: () => boolean) => Promise<number>
  /** The step after that one, with the run's 30-minute outcomes: the IB day's reference price from the stored 04:00 candle (`referenceAfterCandles` when absent); injected like `takeProfit`. */
  reference?: (deps: DayDeps, outcomes: Record<string, CollectOutcome>, stillCurrent: () => boolean) => Promise<number>
  /** The step after that one, with the past days that gained candles in the run (`resendAfterCandles` when absent); injected like `takeProfit`. */
  afterCandles?: (deps: DayDeps, gained: Record<string, ISODate[]>, stillCurrent: () => boolean) => Promise<number>
}

export interface PriceBarsCounts {
  tickers: number
  stored: number
  failed: number
  held: number
  backfilled: number
  /** the 30-minute outcome of each ticker */
  outcomes: Record<string, CollectOutcome>
  /** the past days that gained 30-minute candles in this run, by ticker (the collector's reports); absent when no ticker gained any */
  gained?: Record<string, ISODate[]>
}

export type PriceBarsResult = 'closed' | 'busy' | 'off' | PriceBarsCounts

/** No backfill in a run that starts before this New York wall time, so that the mornings' order jobs never share the provider with one. */
const BACKFILL_FROM = '08:00'
const BACKFILLS_PER_RUN = 2
const STALE_AFTER_MS = 5 * 24 * 3600 * 1000
const HELD: readonly CollectOutcome[] = ['split-pending', 'splits-changed', 'terms-changed', 'gap']

/** A run older than this never finished (a database call has no time limit of its own) and is taken over by the next call. */
const STUCK_AFTER_MS = 30 * 60 * 1000

let running: { token: object; startedAt: number } | null = null
let last: { at: Date; result: PriceBarsCounts } | null = null

/** True while a run is going; tests read it to see that a run, however it ended, let go of it. */
export const priceBarsRunning = (): boolean => running !== null

/** The newest run that got as far as the tickers, with its start; null before the first one. */
export const lastPriceBarsResult = (): { at: Date; result: PriceBarsCounts } | null => last

interface RunState {
  priceBars: PriceBarsDeps
  at: Date
  today: ISODate
  mayBackfill: boolean
  tally: Tally
}

/** What a run counts as it goes: it exists before the day is known, so the summary can answer for a run that fails at once. */
interface Tally {
  backfilled: number
  gained: Record<string, ISODate[]>
}

// A mark that cannot be written is logged on its own: the candles are stored, so the ticker's outcome stands, and the ticker
// is backfilled again at the next run (earlier days are inserted only where they are missing).
async function mark(repo: PriceBarRepo, ticker: string, size: BarSize): Promise<void> {
  try {
    if (!(await repo.tickers.markBackfilled(ticker, size))) console.error('[price-bars] no row to mark:', ticker, size)
  } catch (e) {
    console.error('[price-bars] marking failed:', ticker, size, String(e))
  }
}

// A failed unmark is logged: the outcome stands, and the next run's outcome unmarks again.
async function unmarkQuietly(repo: PriceBarRepo, ticker: string, size: BarSize): Promise<void> {
  try {
    await repo.tickers.unmark(ticker, size)
  } catch (e) {
    console.error('[price-bars] unmarking failed:', ticker, size, String(e))
  }
}

// The outcome and the streak of failed runs in a row are kept for the status route; a write that fails is logged and changes no count of the run.
async function storeOutcome(repo: PriceBarRepo, ticker: string, outcome: CollectOutcome): Promise<void> {
  try {
    await repo.tickers.recordOutcome(ticker, outcome)
  } catch (e) {
    console.error('[price-bars] outcome not stored:', ticker, String(e))
  }
}

/**
 * One ticker: the 30-minute fetch (`60d` as a backfill when the ticker is not marked backfilled and a backfill is allowed,
 * else `5d`), then the 1-hour backfill once. A backfill is marked only after `stored`, and a ticker whose 30-minute fetch
 * did not store gets no 1-hour request. Its 30-minute and 1-hour backfills count as one of the two.
 *
 * A marked ticker whose newest candle is more than 5 days old and whose mark is itself more than 5 days old has a gap that the
 * `5d` fetch cannot close: the mark is cleared first, so that the need for a `60d` outlives the `5d` fetches it gets while it
 * waits for a place, which would otherwise make it look current. A stale ticker with a recent mark (its last backfill found
 * nothing newer, a suspended ticker) is left alone, so that it is retried once in 5 days and not at every run.
 *
 * A 30-minute outcome of `gap` or `terms-changed` clears the mark at once, whatever its age: the `5d` answer cannot be compared
 * with what is stored, and only the range that overlaps it (`60d`) can bridge the gap or end the hold, so the ticker asks for
 * it at every run that may backfill until one stores. A held ticker gets no 1-hour request.
 */
async function serveTicker(ticker: string, source: BarSource, run: RunState): Promise<CollectOutcome> {
  const { collect, repo } = run.priceBars
  await repo.tickers.ensure(ticker, source)
  const state = await repo.tickers.get(ticker)
  let backfilled30m = state?.backfilled30m === true
  // one read serves the stale step and the late-entry step
  const newest = backfilled30m && state?.backfilled30mAt != null ? await repo.newestStart(ticker, '30m') : null
  if (backfilled30m && state?.backfilled30mAt != null && run.at.getTime() - state.backfilled30mAt > STALE_AFTER_MS) {
    if (newest === null || newest * 1000 < run.at.getTime() - STALE_AFTER_MS) {
      await repo.tickers.unmark(ticker, '30m')
      backfilled30m = false
    }
  }
  // a split the calendar listed after the mark was written (and dated beyond what a 5d answer compares) asks for one 60d
  if (backfilled30m && state?.backfilled30mAt != null && run.priceBars.calendarFactors && newest !== null) {
    if (await unmarkForLateEntry(ticker, state.backfilled30mAt, run.today, run.priceBars.calendarFactors, () => unmarkQuietly(repo, ticker, '30m'))) backfilled30m = false
  }

  let counted = false
  const mayBackfill = () => run.mayBackfill && (counted || run.tally.backfilled < BACKFILLS_PER_RUN)
  const count = () => {
    if (!counted) run.tally.backfilled++
    counted = true
  }

  const backfill = !backfilled30m && mayBackfill()
  const outcome = await collect(ticker, '30m', backfill ? '60d' : '5d', (t, dates) => { run.tally.gained[t] = dates })
  if (backfill && outcome === 'stored') {
    count()
    await mark(repo, ticker, '30m')
  }
  if (outcome === 'gap' || outcome === 'terms-changed') await unmarkQuietly(repo, ticker, '30m')
  if (outcome === 'stored' && state?.held !== true && state?.backfilled1h !== true && mayBackfill()) {
    if ((await collect(ticker, '1h', '730d')) === 'stored') {
      count()
      await mark(repo, ticker, '1h')
    }
  }
  return outcome
}

// The clock of the run, with the real one when the injected one throws (the run then fails in its own try).
function startOf(deps: DayDeps): number {
  try {
    return (deps.now?.() ?? new Date()).getTime()
  } catch {
    return Date.now()
  }
}

// The step after the collector's own messages: it judges nothing the collector stores, and a failure of it changes neither the run's result nor `lastPriceBarsResult`.
async function tellTakeProfits(deps: DayDeps, current: () => boolean): Promise<void> {
  try {
    await (deps.priceBars?.takeProfit ?? notifyIbTakeProfit)(deps, current)
  } catch (e) {
    console.error('[ib-take-profit] step failed:', String(e))
  }
}

// The step after that one: the 04:00 candle stored as the IB day's reference price and the provisional orders replaced. Caught like the one before it
// (`referenceAfterCandles` never throws itself; a seam that does is logged under the step's own prefix).
async function storeReferences(deps: DayDeps, outcomes: Record<string, CollectOutcome>, current: () => boolean): Promise<void> {
  try {
    await (deps.priceBars?.reference ?? referenceAfterCandles)(deps, outcomes, current)
  } catch (e) {
    console.error('[ib-reference] step failed:', String(e))
  }
}

// The step after that one: the orders of the day sent again when a past day that gained candles moved them. Caught like the one before it
// (`resendAfterCandles` never throws itself; a seam that does is logged under the step's own prefix).
async function sendAfterCandles(deps: DayDeps, gained: Record<string, ISODate[]>, current: () => boolean): Promise<void> {
  try {
    await (deps.priceBars?.afterCandles ?? resendAfterCandles)(deps, gained, current)
  } catch (e) {
    console.error('[ib-after-candles] step failed:', String(e))
  }
}

/**
 * Collects the candles of every live ticker (active and paused runs of all three strategies) and of the owner's list, in that
 * order, one request at a time. No run lock, no change to any run or order; its only message is the once-a-day notice of
 * candles that fell behind or are not being stored (`notifyPriceBars`), the messages of newly opened decisions (`notifySplitDecisions`), the
 * line that tells once per run and day that a take-profit price was reached (`notifyIbTakeProfit`), then the IB day's reference price stored from
 * the 04:00 candle with the provisional orders it changes sent again before 09:30 (`referenceAfterCandles`) and, last, the orders of the day sent
 * again when a past day that gained candles in this run moved them (`resendAfterCandles`, only where orders were sent for that day). Never throws; a ticker that
 * goes wrong is logged and counted as failed, and the others go on. One run at a time: a call while one is going answers
 * 'busy', unless that run is more than 30 minutes old: it is then taken over (one error line, a new token), and the old run, if
 * it ever resumes, stops before its next ticker and before the notice. The crons call it at 34 minutes of the trading day;
 * nothing runs at start-up.
 */
export async function runPriceBars(deps: DayDeps): Promise<PriceBarsResult> {
  const priceBars = deps.priceBars
  if (!priceBars) return 'off'
  const startedAt = startOf(deps)
  if (running) {
    if (startedAt - running.startedAt <= STUCK_AFTER_MS) return 'busy'
    console.error(`price bars: a run from ${new Date(running.startedAt).toISOString()} never finished; starting a new one`)
  }
  const token = {}
  running = { token, startedAt }
  const current = () => running?.token === token
  const outcomes: Record<string, CollectOutcome> = {}
  const tally: Tally = { backfilled: 0, gained: {} }
  const summary = (): PriceBarsCounts => {
    const all = Object.values(outcomes)
    return {
      tickers: all.length,
      stored: all.filter((o) => o === 'stored').length,
      failed: all.filter((o) => o === 'failed' || o === 'no-data').length,
      held: all.filter((o) => HELD.includes(o)).length,
      backfilled: tally.backfilled,
      outcomes,
      ...(Object.keys(tally.gained).length > 0 ? { gained: tally.gained } : {}),
    }
  }
  try {
    const { at, today, time } = nyNow(deps)
    if (!dayInfo(today).open) return 'closed'
    const run: RunState = { priceBars, at, today, mayBackfill: time >= BACKFILL_FROM, tally }

    const list = await tickerList(deps, priceBars.ownerTickers, () => simBarTickers(priceBars.repo, today), 'price bars')
    for (const { ticker, source } of await withStoredRuns(list, () => priceBars.repo.tickers.withSource('run'), 'price bars')) {
      if (!current()) return summary() // taken over while a request hung: the new run serves the tickers
      try {
        outcomes[ticker] = await serveTicker(ticker, source, run)
      } catch (e) {
        outcomes[ticker] = 'failed'
        console.error('[price-bars] ticker failed:', ticker, String(e))
      }
      // a run that was taken over while this ticker hung records nothing: the new run serves it, and its streak is not counted twice
      if (current()) await storeOutcome(priceBars.repo, ticker, outcomes[ticker]!)
    }
    const result = summary()
    if (!current()) return result
    last = { at, result }
    await notifyPriceBars(deps, result)
    await notifySplitDecisions(deps)
    if (current()) await tellTakeProfits(deps, current)
    if (current()) await storeReferences(deps, outcomes, current)
    if (current()) await sendAfterCandles(deps, tally.gained, current)
    return result
  } catch (e) {
    console.error('[price-bars] run failed:', String(e))
    return summary()
  } finally {
    if (current()) running = null
  }
}
