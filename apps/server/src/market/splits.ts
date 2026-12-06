import { prevTradingDay, type ISODate } from '@st/calendar'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import type { BarRow } from '../db/repos-bars'
import { sameRatio } from '../domain/split-calendar'
import type { NewPriceSplit, PriceSplitRepo } from '../domain/repo-types'
import { inRange } from './bars'

/**
 * `pending` counts the days of the splits that are to be recorded and could not be, the reported ones and the ones a refresh answer
 * added, each day once: the caller stores no price from that answer.
 */
export type RecordSplits = (ticker: string, reported: readonly SplitEvent[]) => Promise<{ recorded: number; pending: number }>

/** What the steps after a record are told about it (`onRecorded`). */
export interface RecordedContext {
  /** The record replaced a split the owner had entered by hand. */
  replacedOwner: boolean
  /** The record came with a refresh and a stored price is dated before it. */
  refreshed: boolean
  /** False: the merge and after-split steps run, the notice sends nothing. */
  announce: boolean
  /** The quiet members of the group, oldest first, on the one member whose notice carries the summary line; [] elsewhere. */
  older: { effectiveOn: ISODate; numerator: number; denominator: number }[]
  amendedFrom: { numerator: number; denominator: number } | null
}

export interface SplitRecorderDeps {
  fetchBars: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>
  repos: {
    priceHistoryRepo: { oldestDate(ticker: string): Promise<string | null> }
    priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker' | 'recordGroup'>
  }
  today: () => ISODate
  /**
   * Called for a record that changed something the owner holds: it came with a refresh of stored prices, or it replaced
   * a split the owner had entered by hand (`ctx.replacedOwner`). A split recorded with nothing stored before it is not announced.
   */
  onRecorded?: (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>
}

const oldestFirst = (events: readonly SplitEvent[]): SplitEvent[] => [...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

// The provider's prices are adjusted for every split it knows, so every split it reports is recorded, unless it is
// recorded as the provider's already or still to come. When a stored price is dated before the split, the record is
// written together with a refresh of every stored day, from the oldest through the last finished one; when none is,
// there is nothing to refresh and the split is recorded alone.
// The refresh answer lists every split of the stored range, and the bars it carries are adjusted for all of them: each
// one that is not recorded yet is recorded in the same transaction with those bars (`recordGroup`), whether or not the
// request reported it. A stored day the answer leaves out is adjusted by the ratio, and the recorder says so.
// Never throws: what could not be recorded is logged and counted as pending, by day.
export function makeSplitRecorder(deps: SplitRecorderDeps): RecordSplits {
  const { repos } = deps

  return async (ticker, reported) => {
    if (reported.length === 0) return { recorded: 0, pending: 0 }

    let due = oldestFirst(reported)
    let today: ISODate
    let oldest: ISODate | null
    let lastFinished: ISODate
    // The provider's splits that are recorded, by day. An owner's row does not count: the provider's record replaces it.
    const known = new Map<ISODate, { numerator: number; denominator: number }>()
    try {
      today = deps.today()
      due = due.filter((s) => s.date <= today)
      if (due.length === 0) return { recorded: 0, pending: 0 }
      for (const r of await repos.priceSplitRepo.listForTicker(ticker)) if (r.source === 'provider') known.set(r.effectiveOn, r)
      for (const s of due) {
        const row = known.get(s.date)
        // A provider's record is not amended here; the stored prices stay adjusted for the ratio it was recorded with.
        if (row !== undefined && !sameRatio(row, s, 0)) {
          console.warn(`[splits] ${ticker}: the provider now reports the split of ${s.date} as ${s.numerator}-for-${s.denominator}; it is recorded as ${row.numerator}-for-${row.denominator} and stays so`)
        }
      }
      due = due.filter((s) => !known.has(s.date))
      if (due.length === 0) return { recorded: 0, pending: 0 }
      oldest = await repos.priceHistoryRepo.oldestDate(ticker)
      lastFinished = prevTradingDay(today)
    } catch (e) {
      // What is stored could not be read, so the splits still due cannot be recorded.
      console.error('[splits] reported splits could not be checked:', ticker, String(e))
      return { recorded: 0, pending: new Set(due.map((s) => s.date)).size }
    }

    let recorded = 0
    // The days that could not be recorded; a day that fails in two refreshes of this call counts once.
    const pendingDays = new Set<ISODate>()
    for (const head of due) {
      // Recorded earlier in this call, with the refresh of an older reported split.
      if (known.has(head.date)) continue
      // The oldest stored day when a stored price is dated before the split; null when there is nothing to refresh.
      const refreshFrom = oldest !== null && oldest < head.date ? oldest : null
      let bars: OHLCBar[] = []
      // With a refresh, every split its answer lists that is still to record joins the reported one, oldest first.
      let group = [head]
      if (refreshFrom !== null) {
        try {
          const answer = await deps.fetchBars(ticker, refreshFrom, lastFinished)
          bars = inRange(answer.bars, refreshFrom, lastFinished)
          const joined = answer.splits.filter((s) => s.date !== head.date && s.date <= today && !known.has(s.date))
          group = oldestFirst([head, ...new Map(joined.map((s) => [s.date, s])).values()])
        } catch (e) {
          pendingDays.add(head.date)
          console.error('[splits] split not recorded, it is retried:', ticker, head.date, String(e))
          continue
        }
      }
      const members: NewPriceSplit[] = group.map((m) => ({ ticker, effectiveOn: m.date, numerator: m.numerator, denominator: m.denominator }))
      // A last-close reference price of a split day is a copy of the close before it, on the old basis.
      const refs = members.flatMap((m) => {
        const before = bars.find((b) => b.date === prevTradingDay(m.effectiveOn))
        return before === undefined ? [] : [{ tradeDate: m.effectiveOn, price: before.close }]
      })
      const rows: BarRow[] = bars.map((b) => ({ ticker, tradeDate: b.date, open: b.open, high: b.high, low: b.low, close: b.close }))
      let writes: Awaited<ReturnType<PriceSplitRepo['recordGroup']>>
      try {
        writes = await repos.priceSplitRepo.recordGroup(ticker, members, rows, refs)
      } catch (e) {
        // The whole group is rolled back: every member stays due.
        for (const m of members) pendingDays.add(m.effectiveOn)
        console.error('[splits] split not recorded, it is retried:', ticker, members.map((m) => m.effectiveOn).join(','), String(e))
        continue
      }
      for (const m of members) known.set(m.effectiveOn, m)
      for (const write of writes) {
        // 'exists': another writer recorded the same split first, with its own refresh.
        if (write.outcome === 'exists') continue
        recorded++
        // A stored day the answer leaves out was adjusted by the ratio, not refreshed.
        const left = Math.max(0, write.adjusted - bars.filter((b) => b.date < write.effectiveOn).length)
        if (left > 0) {
          console.warn(`[splits] ${ticker}: the refresh for the split of ${write.effectiveOn} left out ${left} stored day(s) dated before it; they were adjusted by the ratio`)
        }
        const replacedOwner = write.outcome === 'replaced-owner'
        if (refreshFrom === null && !replacedOwner) continue
        const split = members.find((m) => m.effectiveOn === write.effectiveOn)!
        try {
          await deps.onRecorded?.(split, { replacedOwner, refreshed: refreshFrom !== null, announce: true, older: [], amendedFrom: null })
        } catch (e) {
          console.error('[splits] split recorded, but what follows it failed:', ticker, write.effectiveOn, String(e))
        }
      }
    }
    return { recorded, pending: pendingDays.size }
  }
}
