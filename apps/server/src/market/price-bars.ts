import { addDays, isTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import { MarketDataError, type SplitEvent } from '@st/market-data'
import { epochToEtDate, finishedBars, type BarSize, type IntradayBar } from '@st/market-data/intraday'
import type { PriceBarRepo } from '../domain/repo-types'
import { DAILY_DATES, judgeByDaily, recorded, type DailyAnswer } from './price-bar-daily'
import { compareTerms, termsLine, termsMoved } from './price-bar-terms'
import type { RecordSplits } from './splits'

export type CollectOutcome = 'stored' | 'split-pending' | 'splits-changed' | 'terms-changed' | 'gap' | 'failed' | 'no-data'
export type CollectRange = '5d' | '60d' | '730d'

export interface CollectDeps {
  fetchIntraday: (ticker: string, size: BarSize, range: CollectRange) => Promise<{ bars: IntradayBar[]; splits: SplitEvent[] }>
  fetchDaily: (ticker: string, from: ISODate, to: ISODate) => Promise<DailyAnswer>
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

/**
 * Stores one ticker's answer for one size, keeping every stored candle in one set of share terms: see the four guards in
 * `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` ("Splits") and the rules of a hold in
 * `docs/superpowers/specs/2026-12-01-candle-holds-design.md`. The only writer of candles. Never throws; stores nothing unless it
 * answers 'stored'.
 */
export async function collectBars(ticker: string, size: BarSize, range: CollectRange, deps: CollectDeps): Promise<CollectOutcome> {
  const { priceBarRepo } = deps.repos
  try {
    const today = deps.today()
    let key = await priceBarRepo.providerSplitsKey(ticker)
    // the hold is the ticker's, whatever the size of this answer; read first, because guard 3's daily request is also the one
    // that judges a hold (at most one daily request in a call). `through` is the day its candles differed through, if it kept one
    const state = await priceBarRepo.tickers.get(ticker)
    let held = state?.held === true
    const through = state?.heldThrough ?? null

    // Guard 3: what the answer cannot list, a split dated between the newest stored candle and the start of its range.
    const newest = await priceBarRepo.newestStart(ticker, size)
    let daily: DailyAnswer | null = null
    if (newest !== null) {
      const newestDay = epochToEtDate(newest)
      // a held ticker's 5-day answer is never stored and never judges the hold (it overlaps nothing when this guard fires), so it
      // asks no daily prices: the wider range that can end the hold asks them, and its own answer lists the splits of its range
      if (newestDay < rangeStart(range, today) && !(held && range === '5d')) {
        // a held ticker's request reaches back to the oldest of the dates the hold is judged by (the newest five on or before the day it kept)
        const dates = held && size === '30m' ? await priceBarRepo.lastRegularCloses(ticker, DAILY_DATES, through ?? undefined) : []
        const from = dates.length > 0 && dates[dates.length - 1]!.tradeDate < newestDay ? dates[dates.length - 1]!.tradeDate : newestDay
        daily = await deps.fetchDaily(ticker, from, today)
        if ((await recorded(deps, ticker, daily.splits)).pending) return 'split-pending'
        key = await priceBarRepo.providerSplitsKey(ticker)
      }
    }

    // a held ticker with no stored candle of either size has nothing to mix with
    if (held && newest === null && (await priceBarRepo.newestStart(ticker, size === '30m' ? '1h' : '30m')) === null) {
      await priceBarRepo.tickers.release(ticker)
      held = false
    }

    // the moment is read before the request: a candle that ends while it is out is not over for this answer
    const askedAt = deps.now()
    let answer: Awaited<ReturnType<CollectDeps['fetchIntraday']>>
    try {
      answer = await deps.fetchIntraday(ticker, size, range)
    } catch (e) {
      if (!(e instanceof MarketDataError) || e.kind !== 'no-data') throw e
      console.error('[price-bars] the provider has no data:', ticker, size, range)
      return 'no-data'
    }

    // Guard 1: the splits of the answer, before any of its candles.
    const reported = await recorded(deps, ticker, answer.splits)
    if (reported.pending) return 'split-pending'
    if (reported.any) key = await priceBarRepo.providerSplitsKey(ticker)

    const finished = finishedBars(answer.bars, askedAt)

    // Guard 4: the candles of the past the app holds already, in the terms the stored ones are in now. When most of the ones up
    // to the newest that differs come back in other terms the ticker is held (stored, so that a restart keeps it) until the
    // provider's prices and the stored candles agree again; a few that differ are revisions, which the stored candles do not take.
    const lastFinishedDay = prevTradingDay(today)
    const past = finished.filter((b) => b.tradeDate <= lastFinishedDay)
    const storedCloses = await priceBarRepo.closesOn(ticker, size, finished.map((b) => b.startAt))
    const days = new Map(past.map((b) => [b.startAt, b.tradeDate]))
    const dayOf = (startAt: number): ISODate => days.get(startAt)!
    const storedPast = new Map(past.filter((b) => storedCloses.has(b.startAt)).map((b) => [b.startAt, storedCloses.get(b.startAt)!]))
    const fetchedPast = new Map(past.map((b) => [b.startAt, b.close]))
    const c = compareTerms(storedPast, fetchedPast, dayOf)
    if (termsMoved(c)) {
      await priceBarRepo.tickers.hold(ticker, { compared: c.compared, differed: c.differed, factorPpm: c.factorPpm, through: c.through })
      console.warn('[price-bars] terms changed, ticker held:', termsLine(ticker, size, range, c))
      return 'terms-changed'
    }
    if (c.differed > 0) console.warn('[price-bars] revised candles, stored as they are:', termsLine(ticker, size, range, c))

    if (held) {
      // Only candles dated on or before the day the hold kept say whether it may end: the ones after it agree whatever the terms.
      const upTo = <V>(m: ReadonlyMap<number, V>) => new Map([...m].filter(([startAt]) => through === null || dayOf(startAt) <= through))
      const cT = compareTerms(upTo(storedPast), upTo(fetchedPast), dayOf)
      if (cT.compared === 0) {
        // a 5-day answer is never appended beside the old candles, so it makes no judgement: the 60-day one judges and stores in one call
        if (range === '5d') {
          console.warn(`[price-bars] hold kept, 5-day answer compares no candle of the held days (through ${through ?? 'any day'}):`, `${ticker} ${size}`)
          return 'terms-changed'
        }
        // nothing was compared candle by candle (no overlap, or only stored closes of 0): the provider's daily prices decide
        const verdict = await judgeByDaily({ ticker, size, today, finished, deps, daily, through })
        if (!verdict.agrees) return verdict.outcome
        if (verdict.recorded) key = await priceBarRepo.providerSplitsKey(ticker)
      } else if (termsMoved(cT)) {
        console.warn('[price-bars] hold kept, answer against stored candles:', termsLine(ticker, size, range, cT))
        return 'terms-changed'
      }
      await priceBarRepo.tickers.release(ticker)
    }

    // only a wider range may bridge a gap: a 5-day answer is never appended beside candles it cannot be compared with
    if (newest !== null && finished.length > 0 && storedCloses.size === 0 && range === '5d') return 'gap'

    // Guard 2 is inside the store: the split rows are read again there, in the transaction that writes.
    return await priceBarRepo.store(ticker, size, finished, today, key)
  } catch (e) {
    console.error('[price-bars] collect failed:', ticker, size, range, String(e))
    return 'failed'
  }
}
