import type { ISODate } from '@st/calendar'
import type { SplitEvent } from '@st/market-data'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import { compareTerms, differs, termsLine, termsMoved, type TermsComparison } from './price-bar-terms'
import type { CollectDeps } from './price-bars'

/** How many stored trade dates the daily prices are compared with. */
export const DAILY_DATES = 5

export interface DailyAnswer {
  bars: { date: ISODate; close: bigint }[]
  splits: SplitEvent[]
}

// Hands splits to the recorder (none: nothing to ask) and says whether one is still pending and whether any was recorded.
export async function recorded(deps: Pick<CollectDeps, 'recordSplits'>, ticker: string, splits: readonly SplitEvent[]): Promise<{ pending: boolean; any: boolean }> {
  if (splits.length === 0) return { pending: false, any: false }
  const result = await deps.recordSplits(ticker, splits)
  return { pending: result.pending > 0, any: result.recorded > 0 }
}

type DailyVerdict = { agrees: true; recorded: boolean } | { agrees: false; outcome: 'terms-changed' | 'split-pending' }

/**
 * Judges a held ticker whose 30-minute answer of a wide range (`60d` or `730d`: a `5d` answer never judges) compared nothing with
 * the stored candles of the held days (no overlap, or only stored closes of 0) by the provider's daily prices, with the same
 * factor of 1.4 as the candle comparison. It agrees only when (a) the closes of the last regular candle of the newest five stored
 * dates, on or before the day the hold kept (`through`; any day when it kept none), are in the terms of the daily closes of those
 * dates (at least one date compared, and not more than half of the ones up to the newest that differs differing) and (b) the
 * answer's own candles are in them too (the last regular candle of each of its earlier days against that day's daily close; at
 * least one day compared) and (c) the daily closes are one series (no two consecutive ones, from the oldest of the stored dates
 * on, differ by 1.4 or more: a step in them is a split the provider has not applied to all of them). Nothing compared, or no
 * stored candle to compare, is no evidence. Only the 30-minute size is judged this way. Every check that keeps the hold logs it.
 *
 * `daily` is the daily answer the call already has (guard 3's request, whose splits were handed to the recorder): there is at
 * most one daily request in a call. Without it the request is made here and its splits go to the recorder first; a recorded one
 * adjusts the stored candles, so the closes to compare are read again. A request that fails throws, and the ticker stays held.
 */
export async function judgeByDaily(a: {
  ticker: string
  size: BarSize
  today: ISODate
  finished: readonly IntradayBar[]
  deps: Pick<CollectDeps, 'fetchDaily' | 'recordSplits' | 'repos'>
  daily: DailyAnswer | null
  /** The day the hold's candles differed through: the stored dates compared are the newest ones on or before it (null: any). */
  through: ISODate | null
}): Promise<DailyVerdict> {
  const { priceBarRepo } = a.deps.repos
  const changed = { agrees: false, outcome: 'terms-changed' } as const
  // the check that keeps a hold is logged: a ticker can stay held for days, and the operator reads why here
  const kept = (what: string, c?: TermsComparison): typeof changed => {
    console.warn(`[price-bars] hold kept, ${what}:`, c ? termsLine(a.ticker, a.size, 'daily', c) : `${a.ticker} ${a.size}`)
    return changed
  }
  if (a.size !== '30m') return kept('only the 30-minute size is judged by daily prices')
  const read = () => priceBarRepo.lastRegularCloses(a.ticker, DAILY_DATES, a.through ?? undefined)
  let dates = await read()
  if (dates.length === 0) return kept('no stored candle to compare')

  let daily = a.daily
  let recordedAny = false
  if (daily === null) {
    daily = await a.deps.fetchDaily(a.ticker, dates[dates.length - 1]!.tradeDate, a.today)
    const reported = await recorded(a.deps, a.ticker, daily.splits)
    if (reported.pending) return { agrees: false, outcome: 'split-pending' }
    if (reported.any) {
      recordedAny = true
      dates = await read()
      if (dates.length === 0) return kept('no stored candle to compare after the split')
    }
  }

  const dailyByDate = new Map(daily.bars.map((b) => [b.date, b.close]))
  const stored = compareTerms(new Map(dates.map((d) => [d.tradeDate, d.close])), dailyByDate, (d) => d)
  if (stored.compared === 0 || termsMoved(stored)) return kept('stored closes against daily closes', stored)

  // (c) the daily closes are one series: no step of 1.4 or more between two consecutive ones, from the oldest of the stored dates on
  const oldest = dates[dates.length - 1]!.tradeDate
  const closes = daily.bars.filter((b) => b.date >= oldest && b.close > 0n).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0))
  const step = closes.findIndex((b, i) => i > 0 && differs(closes[i - 1]!.close, b.close))
  if (step > 0) {
    const [from, to] = [closes[step - 1]!, closes[step]!]
    return kept(`daily closes step ${from.date} ${from.close} to ${to.date} ${to.close}`)
  }

  // the last regular finished candle of each earlier day of the answer
  const last = new Map<string, IntradayBar>()
  for (const b of a.finished) {
    if (b.session !== 'regular' || b.tradeDate >= a.today) continue
    const had = last.get(b.tradeDate)
    if (had === undefined || b.startAt > had.startAt) last.set(b.tradeDate, b)
  }
  const answer = compareTerms(dailyByDate, new Map([...last].map(([date, b]) => [date, b.close])), (d) => d)
  // nothing compared (no regular candle of an earlier day with a daily bar) is no evidence either
  if (answer.compared === 0 || termsMoved(answer)) return kept('answer against daily closes', answer)
  return { agrees: true, recorded: recordedAny }
}
