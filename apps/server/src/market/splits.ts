import { prevTradingDay, type ISODate } from '@st/calendar'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import type { BarRow } from '../db/repos-bars'
import { sameRatio } from '../domain/split-calendar'
import type { NewPriceSplit, PendingSplitRow, PriceSplitPendingRepo, PriceSplitRepo } from '../domain/repo-types'
import { inRange } from './bars'
import { addSummary, announced, dueSplits, oldestDue, recentFromDay, type DueSplit, type SplitOrigin } from './split-group'

export interface RecordSplitsOptions {
  /** The reported splits of this call are judged as joined ones (announced only when recent or current). */
  quiet?: boolean
  /** Every pending row of the ticker is tried, whatever its last try (the daily sweep). */
  retryAll?: boolean
}

/**
 * `pending` counts the days of the splits that are to be recorded and could not be, the reported ones, the pending rows and the ones a
 * refresh answer added, each day once: the caller stores no price from that answer. A pending row that is not due for a retry is not tried
 * but counts. A call that reports nothing still retries the pending rows of the ticker that are due.
 */
export type RecordSplits = (ticker: string, reported: readonly SplitEvent[], opts?: RecordSplitsOptions) => Promise<{ recorded: number; pending: number }>

/** What the steps after a record are told about it (`onRecorded`). */
export interface RecordedContext {
  /** The record replaced a split the owner had entered by hand. */
  replacedOwner: boolean
  /** The record came with a refresh and a stored price is dated before it. */
  refreshed: boolean
  /** False: the merge and after-split steps run, the notice sends nothing. */
  announce: boolean
  /**
   * No stored price is dated before the record, it replaced no owner's row and amended no ratio: the steps run and the summary leaves it out.
   * `announce` is true only when an active or paused IB run's latest cycle began on or before the split's day (or the cycle starts could not be read).
   */
  alone: boolean
  /** The quiet members of the group, oldest first, on the one member whose notice carries the summary line; [] elsewhere. */
  older: { effectiveOn: ISODate; numerator: number; denominator: number }[]
  amendedFrom: { numerator: number; denominator: number } | null
}

export interface SplitRecorderDeps {
  fetchBars: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>
  repos: {
    priceHistoryRepo: { oldestDate(ticker: string): Promise<string | null> }
    priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker' | 'recordGroup'>
    priceSplitPendingRepo: PriceSplitPendingRepo
  }
  today: () => ISODate
  /** The clock of the pending rows' retry rule; the real one by default. */
  now?: () => Date
  /** The latest cycle's start date of every active or paused IB run on the ticker; a split on or after one is current. */
  cycleStarts: (ticker: string) => Promise<ISODate[]>
  /**
   * Called for every written member. `ctx.announce` says whether the owner is told: a record that changed something the owner holds
   * (a stored price is dated before it, it replaced a split the owner had entered by hand (`ctx.replacedOwner`), or it amended a provider's
   * row of another ratio (`ctx.amendedFrom`)) is announced when recent or current, else quiet; a quiet record runs the steps and sends no
   * notice. A split recorded with nothing stored before it, no owner's row to replace and no ratio amended is `ctx.alone`: the steps run, and the
   * notice is sent only when an IB run's latest cycle assumes it.
   */
  onRecorded?: (split: NewPriceSplit, ctx: RecordedContext) => Promise<void>
}

// The provider's prices are adjusted for every split it knows, so every split it reports is recorded, unless it is
// recorded as the provider's already with that ratio or still to come; a provider's row with another ratio is amended (`recordGroup`). When a stored price is dated before the split, the record is
// written together with a refresh of every stored day, from the oldest through the last finished one; when none is,
// there is nothing to refresh and the split is recorded alone.
// The refresh answer lists every split of the stored range, and the bars it carries are adjusted for all of them: each
// one that is not recorded yet is recorded in the same transaction with those bars (`recordGroup`), whether or not the
// request reported it. A stored day the answer leaves out is adjusted by the ratio (by old over new for an amendment), and the recorder says so.
// A split that could not be recorded is stored in `price_split_pending` and joins the next call for its ticker once it was last tried
// an hour ago (`PENDING_RETRY_MS`), whatever that call reports; until it is recorded or dropped its day counts as pending.
// Never throws: what could not be recorded is logged and counted as pending, by day.
export function makeSplitRecorder(deps: SplitRecorderDeps): RecordSplits {
  const { repos } = deps

  return async (ticker, reported, opts = {}) => {
    let pend: PendingSplitRow[] = []
    try {
      pend = await repos.priceSplitPendingRepo.list(ticker)
    } catch (e) {
      console.error('[splits] pending splits could not be read:', ticker, String(e))
    }
    const all = dueSplits(reported, pend, opts, (deps.now?.() ?? new Date()).getTime())
    if (all.length === 0 && pend.length === 0) return { recorded: 0, pending: 0 }
    // A pending row that is not due for a retry is not tried, but its day stays unrecorded and counts as pending.
    const dueDays = new Set(all.map((d) => d.event.date))
    const waiting = new Set(pend.map((r) => r.effectiveOn).filter((d) => !dueDays.has(d)))

    let due = all
    let today: ISODate
    let oldest: ISODate | null
    let lastFinished: ISODate
    // The provider's splits that are recorded, by day. An owner's row does not count: the provider's record replaces it.
    const known = new Map<ISODate, { numerator: number; denominator: number }>()
    // The split is recorded as the provider's with this very ratio.
    const isRecorded = (e: SplitEvent): boolean => { const row = known.get(e.date); return row !== undefined && sameRatio(row, e, 0) }
    // The days no group needs to try any more: recorded, recorded by another writer, or dropped.
    const settled = new Set<ISODate>()
    // The days that could not be recorded; a day that fails in two refreshes of this call counts once.
    const pendingDays = new Set<ISODate>()
    const pendingCount = () => new Set([...pendingDays, ...[...waiting].filter((d) => !settled.has(d))]).size
    // Forgets the pending rows of these days: they are recorded, or dropped, and no group tries them any more.
    const forget = async (days: readonly ISODate[]): Promise<void> => {
      if (days.length === 0) return
      for (const day of days) { settled.add(day); pendingDays.delete(day) }
      try {
        await repos.priceSplitPendingRepo.remove(ticker, days)
      } catch (e) {
        console.error('[splits] the pending split could not be removed:', ticker, days.join(','), String(e))
      }
    }
    // Members that could not be recorded (or are held, `stored`): a stored one with the row's ratio is marked tried, one the request or the
    // answer reports with another ratio is put (the row takes that ratio and keeps its `quiet`), the others are stored; a split that arrived
    // joined is stored quiet. A failing write is only logged: the days still count as pending.
    const failed = async (members: readonly DueSplit[]): Promise<void> => {
      for (const m of members) pendingDays.add(m.event.date)
      try {
        const asRow = (m: DueSplit) => pend.some((r) => r.effectiveOn === m.event.date && sameRatio(r, m.event, 0))
        const tried = members.filter((m) => m.stored && asRow(m)).map((m) => m.event.date)
        const puts = members.filter((m) => !m.stored || !asRow(m))
        if (tried.length > 0) await repos.priceSplitPendingRepo.tried(ticker, tried)
        if (puts.length > 0) {
          await repos.priceSplitPendingRepo.put(puts.map((m) => ({
            ticker, effectiveOn: m.event.date, numerator: m.event.numerator, denominator: m.event.denominator, quiet: m.origin === 'joined' ? true : m.quiet,
          })))
        }
      } catch (e) {
        console.error('[splits] the pending split could not be stored; the next request that reports it tries again:', ticker, members.map((m) => m.event.date).join(','), String(e))
      }
    }
    try {
      today = deps.today()
      due = due.filter((d) => d.event.date <= today)
      for (const r of await repos.priceSplitRepo.listForTicker(ticker)) if (r.source === 'provider') known.set(r.effectiveOn, r)
      // A pending row, due or waiting, whose day has the provider's row of its ratio is recorded: nothing is left to retry.
      const recordedRows = pend.filter((r) => {
        const row = known.get(r.effectiveOn)
        const entry = all.find((d) => d.event.date === r.effectiveOn)
        return row !== undefined && sameRatio(row, entry?.event ?? r, 0)
      }).map((r) => r.effectiveOn)
      // A day whose provider's row has another ratio stays due: it is written as an amendment, and its stored prices and candles are put right.
      due = due.filter((d) => !isRecorded(d.event))
      await forget(recordedRows)
      if (due.length === 0) return { recorded: 0, pending: pendingCount() }
      oldest = await repos.priceHistoryRepo.oldestDate(ticker)
      lastFinished = prevTradingDay(today)
    } catch (e) {
      // What is stored could not be read, so the splits still due cannot be recorded: they are stored as pending, and a day that turns out
      // recorded is forgotten by the next call.
      console.error('[splits] reported splits could not be checked:', ticker, String(e))
      await failed(due)
      return { recorded: 0, pending: pendingCount() }
    }

    let recorded = 0
    const recentFrom = recentFromDay(today)
    // The IB cycles' start dates, read at most once per call; null when they could not be read: every member then counts as current.
    let starts: ISODate[] | null | undefined
    const readStarts = async (): Promise<ISODate[] | null> => {
      if (starts !== undefined) return starts
      try {
        starts = await deps.cycleStarts(ticker)
      } catch (e) {
        console.error('[splits] the IB cycles could not be read; every split counts as current:', ticker, String(e))
        starts = null
      }
      return starts
    }
    const reportedDays = new Set(reported.map((r) => r.date))
    const dueBy = new Map(due.map((d) => [d.event.date, d]))
    // A member a refresh answer adds takes how its day arrived when a due entry or a pending row has it.
    const joinedMember = (event: SplitEvent): DueSplit => {
      const entry = dueBy.get(event.date)
      if (entry !== undefined) return { ...entry, event }
      const row = pend.find((r) => r.effectiveOn === event.date)
      return row === undefined ? { event, origin: 'joined', quiet: true, stored: false } : { event, origin: 'reported', quiet: row.quiet, stored: true }
    }

    for (const head of due) {
      // Recorded earlier in this call, with the refresh of an older reported split, or dropped by it.
      if (settled.has(head.event.date) || isRecorded(head.event)) continue
      // The oldest stored day when a stored price is dated before the split; null when there is nothing to refresh.
      const refreshFrom = oldest !== null && oldest < head.event.date ? oldest : null
      let bars: OHLCBar[] = []
      // With a refresh, every split its answer lists that is still to record joins the reported one, oldest first.
      let group = [head]
      if (refreshFrom !== null) {
        try {
          const answer = await deps.fetchBars(ticker, refreshFrom, lastFinished)
          bars = inRange(answer.bars, refreshFrom, lastFinished)
          const listed = new Set(answer.splits.map((s) => s.date))
          // A pending row inside the refreshed range that the answer does not list and no request reported is no longer a split.
          const gone = pend.filter((r) => refreshFrom < r.effectiveOn && r.effectiveOn <= lastFinished && !listed.has(r.effectiveOn)
            && !reportedDays.has(r.effectiveOn) && !settled.has(r.effectiveOn)).map((r) => r.effectiveOn)
          for (const day of gone) console.warn(`[splits] ${ticker}: the provider no longer reports the split of ${day}; it is no longer retried`)
          await forget(gone)
          const joined = answer.splits.filter((s) => s.date !== head.event.date && s.date <= today && !isRecorded(s)).map(joinedMember)
          group = oldestDue([...(gone.includes(head.event.date) ? [] : [head]), ...new Map(joined.map((m) => [m.event.date, m])).values()])
          if (group.length === 0) continue
        } catch (e) {
          console.error('[splits] split not recorded, it is retried:', ticker, head.event.date, String(e))
          await failed([head])
          continue
        }
      }
      const members: NewPriceSplit[] = group.map((m) => ({ ticker, effectiveOn: m.event.date, numerator: m.event.numerator, denominator: m.event.denominator }))
      const rows: BarRow[] = bars.map((b) => ({ ticker, tradeDate: b.date, open: b.open, high: b.high, low: b.low, close: b.close }))
      let writes: Awaited<ReturnType<PriceSplitRepo['recordGroup']>>
      try {
        // Only a stored day the oldest-day read saw is adjusted: one stored since is on the provider's current basis already.
        writes = await repos.priceSplitRepo.recordGroup(ticker, members, rows, refreshFrom ?? head.event.date)
      } catch (e) {
        // The whole group is rolled back: every member stays due.
        console.error('[splits] split not recorded, it is retried:', ticker, members.map((m) => m.effectiveOn).join(','), String(e))
        await failed(group)
        continue
      }
      // `recordGroup` deleted the pending rows of the group's days.
      for (const m of members) { known.set(m.effectiveOn, m); settled.add(m.effectiveOn); pendingDays.delete(m.effectiveOn) }
      // What follows runs for every written member; one that changed nothing the owner holds (no stored price before it, no owner's row, no ratio amended) is `alone`.
      const follow: { split: NewPriceSplit; origin: SplitOrigin; ctx: RecordedContext }[] = []
      for (const write of writes) {
        // 'exists': another writer recorded the same split first, with its own refresh.
        if (write.outcome === 'exists') continue
        recorded++
        // A stored day the answer leaves out was adjusted by the ratio (old over new for an amendment), not refreshed.
        const left = Math.max(0, write.adjusted - bars.filter((b) => b.date < write.effectiveOn).length)
        if (left > 0) {
          console.warn(`[splits] ${ticker}: the refresh for the split of ${write.effectiveOn} left out ${left} stored day(s) dated before it; they were adjusted by the ratio${write.amendedFrom ? ' change' : ''}`)
        }
        const replacedOwner = write.outcome === 'replaced-owner'
        const amended = write.outcome === 'amended'
        const storedBefore = oldest !== null && oldest < write.effectiveOn
        const alone = !storedBefore && !replacedOwner && !amended
        const split = members.find((m) => m.effectiveOn === write.effectiveOn)!
        const member = group.find((m) => m.event.date === write.effectiveOn)!
        // The cycle starts are read only for a member the other rules leave quiet. A member recorded alone is announced only when an IB run's
        // cycle assumes it (or the starts cannot be read), however recent it is.
        let announce: boolean
        if (alone) {
          const cycleStarts = await readStarts()
          announce = cycleStarts === null || cycleStarts.some((start) => write.effectiveOn >= start)
        } else {
          announce = replacedOwner || amended || announced(member, write.effectiveOn, recentFrom, [])
          if (!announce) announce = announced(member, write.effectiveOn, recentFrom, await readStarts())
        }
        follow.push({ split, origin: member.origin, ctx: { replacedOwner, refreshed: refreshFrom !== null && storedBefore, announce, alone, older: [], amendedFrom: write.amendedFrom } })
      }
      follow.sort((a, b) => (a.split.effectiveOn < b.split.effectiveOn ? -1 : a.split.effectiveOn > b.split.effectiveOn ? 1 : 0))
      addSummary(follow)
      for (const { split, ctx } of follow) {
        if (ctx.alone && !ctx.announce) console.log(`[splits] ${ticker}: recorded the split of ${split.effectiveOn} with no stored price before it; no notice`)
        else if (!ctx.announce) console.log(`[splits] ${ticker}: recorded the split of ${split.effectiveOn} quietly (older than ten trading days and before every IB run's current cycle)`)
      }
      for (const { split, ctx } of follow) {
        try {
          await deps.onRecorded?.(split, ctx)
        } catch (e) {
          console.error('[splits] split recorded, but what follows it failed:', ticker, split.effectiveOn, String(e))
        }
      }
    }
    return { recorded, pending: pendingCount() }
  }
}
