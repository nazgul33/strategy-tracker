import { prevTradingDay, type ISODate } from '@st/calendar'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import type { NewPriceSplit, PriceSplitRepo } from '../domain/repo-types'
import { inRange } from './bars'

/** `pending` counts the reported splits that are to be recorded and could not be: the caller stores no price from that answer. */
export type RecordSplits = (ticker: string, reported: readonly SplitEvent[]) => Promise<{ recorded: number; pending: number }>

export interface SplitRecorderDeps {
  fetchBars: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>
  repos: {
    priceHistoryRepo: {
      oldestDate(ticker: string): Promise<string | null>
      listForTicker(ticker: string): Promise<{ tradeDate: string; close: bigint }[]>
    }
    priceSplitRepo: PriceSplitRepo
  }
  today: () => ISODate
  /**
   * Called for a record that changed something the owner holds: it came with a refresh of stored prices, or it replaced
   * a split the owner had entered by hand (`replacedOwner`). A split recorded with nothing stored before it is not announced.
   */
  onRecorded?: (split: NewPriceSplit, replacedOwner: boolean) => Promise<void>
}

type Outcome = Awaited<ReturnType<PriceSplitRepo['record']>>

// The provider's prices are adjusted for every split it knows, so every split it reports is recorded, unless it is
// recorded as the provider's already or still to come. When a stored price is dated before the split, the record is
// written together with a refresh of every stored day, from the oldest through the last finished one; when none is,
// there is nothing to refresh and the split is recorded alone.
// Never throws: what could not be recorded is logged and counted as pending.
export function makeSplitRecorder(deps: SplitRecorderDeps): RecordSplits {
  const { repos } = deps

  async function recordWithRefresh(split: NewPriceSplit, oldest: ISODate, lastFinished: ISODate): Promise<Outcome> {
    const { ticker, effectiveOn } = split
    const storedBefore = (await repos.priceHistoryRepo.listForTicker(ticker)).filter((r) => r.tradeDate < effectiveOn)
    const bars = inRange((await deps.fetchBars(ticker, oldest, lastFinished)).bars, oldest, lastFinished)
    // A last-close reference price of the split day is a copy of the close before it, on the old basis.
    const dayBefore = prevTradingDay(effectiveOn)
    const closeBefore = bars.find((b) => b.date === dayBefore)?.close
    const outcome = await repos.priceSplitRepo.record(
      split,
      bars.map((b) => ({ ticker, tradeDate: b.date, open: b.open, high: b.high, low: b.low, close: b.close })),
      closeBefore === undefined ? null : { tradeDate: effectiveOn, price: closeBefore },
    )
    // A stored day the answer leaves out keeps its price on the old basis. The split is recorded all the same.
    const refreshed = new Set(bars.map((b) => b.date))
    const missed = storedBefore.filter((r) => !refreshed.has(r.tradeDate)).length
    if (outcome !== 'exists' && missed > 0) {
      console.warn(`[splits] ${ticker}: the refresh for the split of ${effectiveOn} left out ${missed} stored day(s) dated before it; their prices are not adjusted`)
    }
    return outcome
  }

  return async (ticker, reported) => {
    const result = { recorded: 0, pending: 0 }
    if (reported.length === 0) return result

    let due = [...reported].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    let oldest: ISODate | null
    let lastFinished: ISODate
    try {
      const today = deps.today()
      due = due.filter((s) => s.date <= today)
      if (due.length === 0) return result
      // An owner's row does not count as recorded: the provider's record replaces it.
      const known = new Set((await repos.priceSplitRepo.listForTicker(ticker)).filter((r) => r.source === 'provider').map((r) => r.effectiveOn))
      due = due.filter((s) => !known.has(s.date))
      if (due.length === 0) return result
      oldest = await repos.priceHistoryRepo.oldestDate(ticker)
      lastFinished = prevTradingDay(today)
    } catch (e) {
      // What is stored could not be read, so the splits still due cannot be recorded.
      console.error('reported splits could not be checked:', ticker, String(e))
      return { recorded: 0, pending: due.length }
    }

    for (const event of due) {
      const split: NewPriceSplit = { ticker, effectiveOn: event.date, numerator: event.numerator, denominator: event.denominator }
      // The oldest stored day when a stored price is dated before the split; null when there is nothing to refresh.
      const refreshFrom = oldest !== null && oldest < event.date ? oldest : null
      let outcome: Outcome
      try {
        outcome = refreshFrom !== null
          ? await recordWithRefresh(split, refreshFrom, lastFinished)
          : await repos.priceSplitRepo.record(split, [], null)
      } catch (e) {
        result.pending++
        console.error('split not recorded, the next price request tries again:', ticker, event.date, String(e))
        continue
      }
      // 'exists': another writer recorded the same split first, with its own refresh.
      if (outcome === 'exists') continue
      result.recorded++
      const replacedOwner = outcome === 'replaced-owner'
      if (refreshFrom === null && !replacedOwner) continue
      try {
        await deps.onRecorded?.(split, replacedOwner)
      } catch (e) {
        console.error('split recorded, but what follows it failed:', ticker, event.date, String(e))
      }
    }
    return result
  }
}
