import { addDays, isTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import type { SplitEvent } from '@st/market-data'
import { epochToEtDate, finishedBars, type BarSize, type IntradayBar } from '@st/market-data/intraday'
import type { PriceBarRepo } from '../domain/repo-types'
import type { RecordSplits } from './splits'

export type CollectOutcome = 'stored' | 'split-pending' | 'splits-changed' | 'terms-changed' | 'gap' | 'failed'
export type CollectRange = '5d' | '60d' | '730d'

export interface CollectDeps {
  fetchIntraday: (ticker: string, size: BarSize, range: CollectRange) => Promise<{ bars: IntradayBar[]; splits: SplitEvent[] }>
  fetchDailySplits: (ticker: string, from: ISODate, to: ISODate) => Promise<SplitEvent[]>
  recordSplits: RecordSplits
  repos: { priceBarRepo: PriceBarRepo }
  now: () => Date
  today: () => ISODate
}

/**
 * The first New York day an answer of this range can hold. `5d` is five session windows: measured at night, before the
 * pre-market of a trading day opens, it is the five previous trading days, so five trading days back from a trading day is
 * where its answer can begin (the extra day is needed there, not a margin); from a day that is not a trading day this goes one
 * day further, the margin that is left. The provider's `60d` and `730d` are also trading days (60 and 730 session windows),
 * and they are taken as calendar days here: that only makes guard 3 ask more often, where a missed split is permanent.
 */
function rangeStart(range: CollectRange, today: ISODate): ISODate {
  if (range !== '5d') return addDays(today, range === '60d' ? -60 : -730)
  let day = today
  for (let steps = isTradingDay(today) ? 5 : 6; steps > 0; steps--) day = prevTradingDay(day)
  return day
}

/** True when a candle present on both sides has a close that differs by a factor of 1.4 or more either way. */
export function termsChanged(stored: ReadonlyMap<number, bigint>, fetched: readonly IntradayBar[]): boolean {
  for (const b of fetched) {
    const was = stored.get(b.startAt)
    if (was === undefined) continue
    const [min, max] = was < b.close ? [was, b.close] : [b.close, was]
    if (max * 10n >= min * 14n) return true
  }
  return false
}

// Hands splits to the recorder (none: nothing to ask) and says whether one is still pending and whether any was recorded.
async function recorded(deps: CollectDeps, ticker: string, splits: readonly SplitEvent[]): Promise<{ pending: boolean; any: boolean }> {
  if (splits.length === 0) return { pending: false, any: false }
  const result = await deps.recordSplits(ticker, splits)
  return { pending: result.pending > 0, any: result.recorded > 0 }
}

/**
 * Stores one ticker's answer for one size, keeping every stored candle in one set of share terms: see the four guards in
 * `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` ("Splits"). The only writer of candles. Never throws; stores
 * nothing unless it answers 'stored'.
 */
export async function collectBars(ticker: string, size: BarSize, range: CollectRange, deps: CollectDeps): Promise<CollectOutcome> {
  const { priceBarRepo } = deps.repos
  try {
    const today = deps.today()
    let key = await priceBarRepo.providerSplitsKey(ticker)

    // Guard 3: what the answer cannot list, a split dated between the newest stored candle and the start of its range.
    const newest = await priceBarRepo.newestStart(ticker, size)
    if (newest !== null) {
      const newestDay = epochToEtDate(newest)
      if (newestDay < rangeStart(range, today)) {
        if ((await recorded(deps, ticker, await deps.fetchDailySplits(ticker, newestDay, today))).pending) return 'split-pending'
        key = await priceBarRepo.providerSplitsKey(ticker)
      }
    }

    // the hold is the ticker's, whatever the size of this answer
    const held = (await priceBarRepo.tickers.get(ticker))?.held === true

    // the moment is read before the request: a candle that ends while it is out is not over for this answer
    const asked = deps.now()
    const answer = await deps.fetchIntraday(ticker, size, range)

    // Guard 1: the splits of the answer, before any of its candles.
    const reported = await recorded(deps, ticker, answer.splits)
    if (reported.pending) return 'split-pending'
    if (reported.any) key = await priceBarRepo.providerSplitsKey(ticker)

    const finished = finishedBars(answer.bars, asked)

    // Guard 4: the candles of the past the app holds already, in the terms the stored ones are in now. A ticker whose terms
    // changed is held (stored, so that a restart keeps it) until an answer that overlaps what is stored agrees with it.
    const lastFinishedDay = prevTradingDay(today)
    const past = finished.filter((b) => b.tradeDate <= lastFinishedDay)
    const storedCloses = await priceBarRepo.closesOn(ticker, size, finished.map((b) => b.startAt))
    const storedPast = new Map(past.filter((b) => storedCloses.has(b.startAt)).map((b) => [b.startAt, storedCloses.get(b.startAt)!]))
    if (termsChanged(storedPast, past)) {
      await priceBarRepo.tickers.hold(ticker)
      return 'terms-changed'
    }
    if (held) {
      // a range that cannot be compared with what is stored never ends a hold
      if (storedPast.size === 0) return 'terms-changed'
      await priceBarRepo.tickers.release(ticker)
    } else if (newest !== null && finished.length > 0 && storedCloses.size === 0 && range === '5d') {
      // only a wider range may bridge a gap: a 5-day answer is never appended beside candles it cannot be compared with
      return 'gap'
    }

    // Guard 2 is inside the store: the split rows are read again there, in the transaction that writes.
    return await priceBarRepo.store(ticker, size, finished, today, key)
  } catch (e) {
    console.error('[price-bars] collect failed:', ticker, size, range, String(e))
    return 'failed'
  }
}
