import { prevTradingDay, type ISODate } from '@st/calendar'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import type { NewPriceSplit, PriceSplitRepo } from '../domain/repo-types'
import { inRange } from './bars'

/** `pending` counts the reported splits that are to be recorded and could not be: the caller stores no price from that answer. */
export type RecordSplits = (ticker: string, reported: readonly SplitEvent[]) => Promise<{ recorded: number; pending: number }>

export interface SplitRecorderDeps {
  fetchBars: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>
  repos: { priceHistoryRepo: { oldestDate(ticker: string): Promise<string | null> }; priceSplitRepo: PriceSplitRepo }
  today: () => ISODate
  /** `replacedOwner`: the provider's record replaced a split the owner had entered by hand. */
  onRecorded?: (split: NewPriceSplit, replacedOwner: boolean) => Promise<void>
}

type Outcome = Awaited<ReturnType<PriceSplitRepo['record']>>

// The provider's prices are adjusted for every split it knows, so a split is recorded only together with a refresh of
// every stored day: from the ticker's oldest stored day through the last finished one. A split before the oldest stored
// day changes no stored price and is not recorded; neither is one of a ticker with no stored price, or one still to come.
// Never throws: what could not be recorded is logged and counted as pending.
export function makeSplitRecorder(deps: SplitRecorderDeps): RecordSplits {
  const { repos } = deps

  async function record(split: NewPriceSplit, oldest: ISODate, lastFinished: ISODate): Promise<Outcome> {
    const { ticker } = split
    // With nothing stored through the last finished day (the only stored price is today's) there is nothing to refresh.
    const bars = oldest <= lastFinished ? inRange((await deps.fetchBars(ticker, oldest, lastFinished)).bars, oldest, lastFinished) : []
    // A last-close reference price of the split day is a copy of the close before it, on the old basis.
    const dayBefore = prevTradingDay(split.effectiveOn)
    const closeBefore = bars.find((b) => b.date === dayBefore)?.close
    return repos.priceSplitRepo.record(
      split,
      bars.map((b) => ({ ticker, tradeDate: b.date, open: b.open, high: b.high, low: b.low, close: b.close })),
      closeBefore === undefined ? null : { tradeDate: split.effectiveOn, price: closeBefore },
    )
  }

  return async (ticker, reported) => {
    const result = { recorded: 0, pending: 0 }
    if (reported.length === 0) return result

    let due = [...reported].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    let oldest: ISODate
    let lastFinished: ISODate
    try {
      const today = deps.today()
      due = due.filter((s) => s.date <= today)
      if (due.length === 0) return result
      const oldestStored = await repos.priceHistoryRepo.oldestDate(ticker)
      if (oldestStored === null) return result
      // An owner's row does not count as recorded: the provider's record replaces it.
      const known = new Set((await repos.priceSplitRepo.listForTicker(ticker)).filter((r) => r.source === 'provider').map((r) => r.effectiveOn))
      due = due.filter((s) => s.date >= oldestStored && !known.has(s.date))
      oldest = oldestStored
      lastFinished = prevTradingDay(today)
    } catch (e) {
      // What is stored could not be read, so no reported split can be told apart from a new one.
      console.error('reported splits could not be checked:', ticker, String(e))
      return { recorded: 0, pending: due.length }
    }

    for (const event of due) {
      const split: NewPriceSplit = { ticker, effectiveOn: event.date, numerator: event.numerator, denominator: event.denominator }
      let outcome: Outcome
      try {
        outcome = await record(split, oldest, lastFinished)
      } catch (e) {
        result.pending++
        console.error('split not recorded, the next price request tries again:', ticker, event.date, String(e))
        continue
      }
      // 'exists': another writer recorded the same split first, with its own refresh.
      if (outcome === 'exists') continue
      result.recorded++
      try {
        await deps.onRecorded?.(split, outcome === 'replaced-owner')
      } catch (e) {
        console.error('split recorded, but what follows it failed:', ticker, event.date, String(e))
      }
    }
    return result
  }
}
