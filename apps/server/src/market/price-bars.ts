import { addDays, isTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import { MarketDataError, type SplitEvent } from '@st/market-data'
import { epochToEtDate, finishedBars, type BarSize, type IntradayBar } from '@st/market-data/intraday'
import { adjustedHoldSplit } from '../domain/hold-adjusted'
import type { PriceBarRepo, PriceSplitRow } from '../domain/repo-types'
import { agreement, calendarLine, calendarShown, compareTerms, termsAgree, termsLine, termsMoved, type CalendarFactor } from './price-bar-terms'
import type { RecordSplits } from './splits'

export type CollectOutcome = 'stored' | 'split-pending' | 'splits-changed' | 'terms-changed' | 'gap' | 'failed' | 'no-data'
export type CollectRange = '5d' | '60d' | '730d'

export interface DailyAnswer {
  splits: SplitEvent[]
}

export interface CollectDeps {
  /** The ticker's calendar entries the collector looks for: with a ratio whose d/n is at least 3% from 1, open, not recorded, dated from 60 trading days before today to 3 trading days after it; oldest first. */
  calendarFactors: (ticker: string, today: ISODate) => Promise<CalendarFactor[]>
  /** The ticker's recorded splits, as `priceSplitRepo.listForTicker` reads them (with `recordedAtMs`); the collector looks for the provider's. */
  providerSplits: (ticker: string) => Promise<PriceSplitRow[]>
  fetchIntraday: (ticker: string, size: BarSize, range: CollectRange) => Promise<{ bars: IntradayBar[]; splits: SplitEvent[] }>
  fetchDaily: (ticker: string, from: ISODate, to: ISODate) => Promise<DailyAnswer>
  recordSplits: RecordSplits
  repos: { priceBarRepo: PriceBarRepo }
  now: () => Date
  today: () => ISODate
  /**
   * Called once, after a 30-minute answer that was stored, with the distinct trade dates before today of its finished candles that were not
   * stored before, ascending, when there is at least one. Today's candles never count (every run writes them again). A throw is logged.
   */
  onGained?: (ticker: string, dates: ISODate[]) => void
}

// Hands splits to the recorder, also none (a pending split of the ticker is retried), and says whether one is still pending and whether any was recorded.
async function recorded(deps: Pick<CollectDeps, 'recordSplits'>, ticker: string, splits: readonly SplitEvent[]): Promise<{ pending: boolean; any: boolean }> {
  const result = await deps.recordSplits(ticker, splits)
  return { pending: result.pending > 0, any: result.recorded > 0 }
}

/**
 * The first New York day an answer of this range can hold. `5d` is five session windows: measured at night, before the
 * pre-market of a trading day opens, it is the five previous trading days, so five trading days back from a trading day is
 * where its answer can begin (the extra day is needed there, not a margin); from a day that is not a trading day this goes one
 * day further, the margin that is left. The provider's `60d` and `730d` are also trading days (60 and 730 session windows),
 * and they are taken as calendar days here: that only makes guard 3 ask more often, where a missed split is permanent.
 */
export function rangeStart(range: CollectRange, today: ISODate): ISODate {
  if (range !== '5d') return addDays(today, range === '60d' ? -60 : -730)
  let day = today
  for (let steps = isTradingDay(today) ? 5 : 6; steps > 0; steps--) day = prevTradingDay(day)
  return day
}

// The past days that gained candles in a stored answer: the candles whose start was not stored before the write. Never throws: the answer is stored.
function reportGained(ticker: string, finished: readonly IntradayBar[], storedBefore: ReadonlyMap<number, bigint>, today: ISODate, deps: Pick<CollectDeps, 'onGained'>): void {
  if (!deps.onGained) return
  const dates = [...new Set(finished.filter((b) => b.tradeDate < today && !storedBefore.has(b.startAt)).map((b) => b.tradeDate))].sort()
  if (dates.length === 0) return
  try {
    deps.onGained(ticker, dates)
  } catch (e) {
    console.error('[price-bars] gained days not reported:', ticker, String(e))
  }
}

// Releases the held ticker when a provider's split recorded after the hold adjusted the days it kept (see `adjustedHoldSplit`), and says so.
async function releasedByRecordedSplit(ticker: string, size: BarSize, range: CollectRange, deps: Pick<CollectDeps, 'providerSplits' | 'repos'>): Promise<boolean> {
  const { priceBarRepo } = deps.repos
  const row = (await priceBarRepo.status(ticker))[0]
  if (!row?.hold) return false
  const split = adjustedHoldSplit(row.hold, row.restartedOn, await deps.providerSplits(ticker))
  if (split === null) return false
  await priceBarRepo.tickers.release(ticker)
  console.warn(
    "[price-bars] hold released, a recorded split adjusted the held days by the hold's factor:",
    `${ticker} ${size} ${range} split ${split.effectiveOn} ${split.numerator}-for-${split.denominator} factor ${row.hold.factorPpm} through ${row.hold.through} held since ${new Date(row.hold.at).toISOString()}`,
  )
  return true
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
    // the hold is the ticker's, whatever the size of this answer. `through` is the day its candles differed through, if it kept one
    const state = await priceBarRepo.tickers.get(ticker)
    let held = state?.held === true
    const through = state?.heldThrough ?? null

    // Guard 3: what the answer cannot list, a split dated between the newest stored candle and the start of its range.
    const newest = await priceBarRepo.newestStart(ticker, size)
    if (newest !== null) {
      const newestDay = epochToEtDate(newest)
      // a held ticker's 5-day answer is never stored and never judges the hold (it overlaps nothing when this guard fires), so it
      // asks no daily prices: the wider ranges ask them for the splits, and their own answers list the splits of their range
      if (newestDay < rangeStart(range, today) && !(held && range === '5d')) {
        const daily = await deps.fetchDaily(ticker, newestDay, today)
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

    // Guard 4: the candles of the past the app holds already, in the terms the stored ones are in now. When, up to any one day, most
    // of the candles come back in other terms (by a factor of 1.1 or more, and three candles at least) the ticker is held (stored,
    // so that a restart keeps it) until the provider's prices and the stored candles agree again; a few that differ are revisions,
    // which the stored candles do not take.
    const lastFinishedDay = prevTradingDay(today)
    const past = finished.filter((b) => b.tradeDate <= lastFinishedDay)
    const storedCloses = await priceBarRepo.closesOn(ticker, size, finished.map((b) => b.startAt))
    const days = new Map(past.map((b) => [b.startAt, b.tradeDate]))
    const dayOf = (startAt: number): ISODate => days.get(startAt)!
    const storedPast = new Map(past.filter((b) => storedCloses.has(b.startAt)).map((b) => [b.startAt, storedCloses.get(b.startAt)!]))
    const fetchedPast = new Map(past.map((b) => [b.startAt, b.close]))

    // The splits the calendar lists: a split of a factor under 1.1 moves no candle past the line below, but is just as much a change
    // of terms. Looked for after guard 1, so that a split the answer reported (recorded, the stored candles adjusted) is not listed.
    for (const entry of await deps.calendarFactors(ticker, today)) {
      const shown = calendarShown(storedPast, fetchedPast, dayOf, entry)
      if (shown.compared < 1 || shown.matched * 2 <= shown.compared) continue
      await priceBarRepo.tickers.hold(ticker, { compared: shown.compared, differed: shown.matched, factorPpm: shown.factorPpm, through: shown.through })
      console.warn('[price-bars] terms changed as the split calendar lists, ticker held:', calendarLine(ticker, size, range, entry, shown))
      return 'terms-changed'
    }

    const c = compareTerms(storedPast, fetchedPast, dayOf)
    if (termsMoved(c)) {
      await priceBarRepo.tickers.hold(ticker, { compared: c.compared, differed: c.differed, factorPpm: c.factorPpm, through: c.through })
      console.warn('[price-bars] terms changed, ticker held:', termsLine(ticker, size, range, c))
      return 'terms-changed'
    }
    if (c.differed > 0) console.warn('[price-bars] revised candles, stored as they are:', termsLine(ticker, size, range, c))

    if (held) {
      // A hold ends only on agreement, and only candles dated on or before the day the hold kept say whether it may: the ones after
      // it agree whatever the terms. More than half of them within 2% of the stored close, and the line of 1.1 not moved over them;
      // nothing compared keeps it (a 5-day answer is never appended beside the old candles, and no other price decides).
      const upTo = <V>(m: ReadonlyMap<number, V>) => new Map([...m].filter(([startAt]) => through === null || dayOf(startAt) <= through))
      const a = agreement(upTo(storedPast), upTo(fetchedPast))
      if (a.compared === 0) {
        // a `60d` is the widest 30-minute answer: when it has finished candles and its window starts after the held days, they left it
        // and no answer will hold them, so a recorded split that adjusted them may end the hold. Otherwise (a `5d`, an empty answer, held
        // days still inside the window) the hold is kept: the held days may be in a wider answer
        const left = range !== '5d' && finished.length > 0 && through !== null && through < rangeStart(range, today)
        if (left && (await releasedByRecordedSplit(ticker, size, range, deps))) {
          held = false
        } else {
          console.warn(`[price-bars] hold kept, answer compares no candle of the held days (through ${through ?? 'any day'}):`, `${ticker} ${size} ${range}`)
          return 'terms-changed'
        }
      } else {
        if (!termsAgree(a)) {
          console.warn('[price-bars] hold kept, answer against stored candles:', `${ticker} ${size} ${range} compared ${a.compared} agreed ${a.agreed}`)
          return 'terms-changed'
        }
        // a safety net: the held days alone must not still show a change of terms. The comparison above already holds the ticker
        // whenever a held day carries one (the compared candles up to a day are the same in both), so this is implied by it
        const scoped = compareTerms(upTo(storedPast), upTo(fetchedPast), dayOf)
        if (termsMoved(scoped)) {
          console.warn('[price-bars] hold kept, answer against stored candles:', termsLine(ticker, size, range, scoped))
          return 'terms-changed'
        }
        await priceBarRepo.tickers.release(ticker)
      }
    }

    // only a wider range may bridge a gap: a 5-day answer is never appended beside candles it cannot be compared with
    if (newest !== null && finished.length > 0 && storedCloses.size === 0 && range === '5d') return 'gap'

    // Guard 2 is inside the store: the split rows are read again there, in the transaction that writes.
    const outcome = await priceBarRepo.store(ticker, size, finished, today, key)
    if (outcome === 'stored' && size === '30m') reportGained(ticker, finished, storedCloses, today, deps)
    return outcome
  } catch (e) {
    console.error('[price-bars] collect failed:', ticker, size, range, String(e))
    return 'failed'
  }
}
