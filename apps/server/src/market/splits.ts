import { prevTradingDay, type ISODate } from '@st/calendar'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import type { NewPriceSplit, PriceSplitRepo } from '../domain/repo-types'
import { inRange } from './bars'

/**
 * `pending` counts the splits that are to be recorded and could not be, the reported ones and the ones a refresh answer added:
 * the caller stores no price from that answer.
 */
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
/** What one refresh fetch answered: the bars of the stored range, the stored days as they were, and every split the answer lists. */
interface Refresh { bars: OHLCBar[]; stored: ISODate[]; splits: SplitEvent[] }

const oldestFirst = (events: readonly SplitEvent[]): SplitEvent[] => [...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
const sameRatio = (a: { numerator: number; denominator: number }, b: { numerator: number; denominator: number }): boolean =>
  a.numerator * b.denominator === a.denominator * b.numerator

// The provider's prices are adjusted for every split it knows, so every split it reports is recorded, unless it is
// recorded as the provider's already or still to come. When a stored price is dated before the split, the record is
// written together with a refresh of every stored day, from the oldest through the last finished one; when none is,
// there is nothing to refresh and the split is recorded alone.
// The refresh answer lists every split of the stored range, and the bars it carries are adjusted for all of them: each
// one that is not recorded yet is recorded in the same pass with those bars, whether or not the request reported it.
// Never throws: what could not be recorded is logged and counted as pending.
export function makeSplitRecorder(deps: SplitRecorderDeps): RecordSplits {
  const { repos } = deps

  async function refresh(ticker: string, oldest: ISODate, lastFinished: ISODate): Promise<Refresh> {
    const stored = (await repos.priceHistoryRepo.listForTicker(ticker)).map((r) => r.tradeDate)
    const answer = await deps.fetchBars(ticker, oldest, lastFinished)
    return { bars: inRange(answer.bars, oldest, lastFinished), stored, splits: answer.splits }
  }

  async function recordWithBars(split: NewPriceSplit, { bars, stored }: Refresh): Promise<Outcome> {
    const { ticker, effectiveOn } = split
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
    const missed = stored.filter((d) => d < effectiveOn && !refreshed.has(d)).length
    if (outcome !== 'exists' && missed > 0) {
      console.warn(`[splits] ${ticker}: the refresh for the split of ${effectiveOn} left out ${missed} stored day(s) dated before it; their prices are not adjusted`)
    }
    return outcome
  }

  return async (ticker, reported) => {
    const result = { recorded: 0, pending: 0 }
    if (reported.length === 0) return result

    let due = oldestFirst(reported)
    let today: ISODate
    let oldest: ISODate | null
    let lastFinished: ISODate
    // The provider's splits that are recorded, by day. An owner's row does not count: the provider's record replaces it.
    const known = new Map<ISODate, { numerator: number; denominator: number }>()
    try {
      today = deps.today()
      due = due.filter((s) => s.date <= today)
      if (due.length === 0) return result
      for (const r of await repos.priceSplitRepo.listForTicker(ticker)) if (r.source === 'provider') known.set(r.effectiveOn, r)
      for (const s of due) {
        const row = known.get(s.date)
        // A provider's record is never amended; the stored prices stay adjusted for the ratio it was recorded with.
        if (row !== undefined && !sameRatio(row, s)) {
          console.warn(`[splits] ${ticker}: the provider now reports the split of ${s.date} as ${s.numerator}-for-${s.denominator}; it is recorded as ${row.numerator}-for-${row.denominator} and stays so`)
        }
      }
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
      // Recorded earlier in this pass, with the refresh of an older reported split.
      if (known.has(event.date)) continue
      // The oldest stored day when a stored price is dated before the split; null when there is nothing to refresh.
      const refreshFrom = oldest !== null && oldest < event.date ? oldest : null
      let fetched: Refresh | null = null
      // With a refresh, every split its answer lists that is still to record joins the reported one, oldest first.
      let group = [event]
      if (refreshFrom !== null) {
        try {
          fetched = await refresh(ticker, refreshFrom, lastFinished)
        } catch (e) {
          result.pending++
          console.error('split not recorded, the next price request tries again:', ticker, event.date, String(e))
          continue
        }
        const joined = fetched.splits.filter((s) => s.date !== event.date && s.date <= today && !known.has(s.date))
        group = oldestFirst([event, ...new Map(joined.map((s) => [s.date, s])).values()])
      }
      for (const [n, member] of group.entries()) {
        const split: NewPriceSplit = { ticker, effectiveOn: member.date, numerator: member.numerator, denominator: member.denominator }
        let outcome: Outcome
        try {
          outcome = fetched !== null ? await recordWithBars(split, fetched) : await repos.priceSplitRepo.record(split, [], null)
        } catch (e) {
          // The rest of the group waits with it: recorded oldest first, a reported split stays due until the ones before it are in.
          result.pending += group.length - n
          console.error('split not recorded, the next price request tries again:', ticker, member.date, String(e))
          break
        }
        known.set(member.date, member)
        // 'exists': another writer recorded the same split first, with its own refresh.
        if (outcome === 'exists') continue
        result.recorded++
        const replacedOwner = outcome === 'replaced-owner'
        if (fetched === null && !replacedOwner) continue
        try {
          await deps.onRecorded?.(split, replacedOwner)
        } catch (e) {
          console.error('split recorded, but what follows it failed:', ticker, member.date, String(e))
        }
      }
    }
    return result
  }
}
