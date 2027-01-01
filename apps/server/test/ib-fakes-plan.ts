import { isDayHoldOf } from '../src/domain/ib/load'
import { snapshotTables } from './booking-fakes'
import type { SplitEventFake } from './split-pause-fakes'
import type {
  IbCancelWrite, IbDayCancelRepo, IbDayCancelRow, IbDayLogRepo, IbDayLogRow, IbDayNoticeKind, IbDayNoticeRepo, IbDayPartFull, IbDayPartRow,
  IbDayPlanRepo, IbHoldRepo, IbHoldRow, IbRunRepo, IbRunRow, NewIbDayLog, NewIbDayPart,
} from '../src/domain/ib/repo-types'

export function makeIbNoticeFake() {
  const notices: { runId: number; tradeDate: string; kind: IbDayNoticeKind; price?: bigint }[] = []
  const ibDayNoticeRepo = {
    async has(runId: number, tradeDate: string, kind: IbDayNoticeKind) { return notices.some((n) => n.runId === runId && n.tradeDate === tradeDate && n.kind === kind) },
    async get(runId: number, tradeDate: string, kind: IbDayNoticeKind) {
      const mark = notices.find((n) => n.runId === runId && n.tradeDate === tradeDate && n.kind === kind)
      return mark === undefined ? null : { price: mark.price ?? null }
    },
    async put(runId: number, tradeDate: string, kind: IbDayNoticeKind, price?: bigint | null) {
      // No `price` key for a mark without one, so that a test can compare a mark by run, day and kind.
      if (!notices.some((n) => n.runId === runId && n.tradeDate === tradeDate && n.kind === kind)) notices.push({ runId, tradeDate, kind, ...(price == null ? {} : { price }) })
    },
    async remove(runId: number, tradeDate: string, kind: IbDayNoticeKind) { for (let i = notices.length - 1; i >= 0; i--) if (notices[i]!.runId === runId && notices[i]!.tradeDate === tradeDate && notices[i]!.kind === kind) notices.splice(i, 1) },
  } satisfies IbDayNoticeRepo
  return { ibDayNoticeRepo, notices }
}

const byDayThenPart = (a: IbDayPartFull, b: IbDayPartFull) => (a.tradeDate !== b.tradeDate ? (a.tradeDate < b.tradeDate ? -1 : 1) : a.part === b.part ? 0 : a.part === 'limit' ? -1 : 1)

const LOG_KINDS: readonly string[] = ['morning', 'resend', 'provisional', 'skipped', 'paused', 'changed', 'cancelled']
/** Refuses what the enum column refuses. */
function checkLogKind(kind: string): void {
  if (!LOG_KINDS.includes(kind)) throw new Error(`ib day log kind '${kind}' is refused`)
}

/** The day plan and its cancel marks, with the rules of `repos-ib-plan.ts`; `addLog` writes into the fake's own day log. */
export function makeIbPlanFake(store: {
  logs: IbDayLogRow[]; addLog: (row: NewIbDayLog) => number; sentAtOf: (row: IbDayLogRow) => number
  runs: IbRunRow[]; holds: IbHoldRow[]; notices: { runId: number; tradeDate: string; kind: IbDayNoticeKind }[]
  /** What a cancel with an event writes to; a host fake's own. */
  splitEvents?: () => SplitEventFake
  repos: () => { ibRunRepo: Pick<IbRunRepo, 'updateStatus'>; ibHoldRepo: Pick<IbHoldRepo, 'insert'>; ibDayLogRepo: Pick<IbDayLogRepo, 'insert'> }
}) {
  // A hand-made row without `voided` is a live part.
  const plans: (IbDayPartFull & { voided?: number })[] = []
  const cancels: (IbDayCancelRow & { runId: number })[] = []
  let lastId = 0
  const ofDay = (runId: number, day: string) => plans.filter((p) => p.runId === runId && p.tradeDate === day).sort(byDayThenPart)
  const of = (runId: number, day: string) => ofDay(runId, day).filter((p) => !p.voided)
  const whole = ({ voided: _v, ...p }: IbDayPartFull & { voided?: number }): IbDayPartFull => structuredClone(p)
  const markOf = (runId: number, day: string) => cancels.find((c) => c.runId === runId && c.tradeDate === day)
  // The unique key: a part given twice writes nothing.
  const twice = (parts: readonly NewIbDayPart[]) => new Set(parts.map((p) => p.part)).size !== parts.length
  const add = (parts: readonly NewIbDayPart[]) => {
    if (twice(parts)) return false
    for (const p of parts) plans.push({ ...structuredClone(p), id: ++lastId, voided: 0 })
    return true
  }
  const rows = (match: (p: IbDayPartFull) => boolean): IbDayPartRow[] =>
    plans.filter((p) => !p.voided && match(p)).sort(byDayThenPart).map(({ stateJson: _s, explainJson: _e, voided: _v, ...p }) => structuredClone(p))
  const voidDay = (runId: number, day: string) => {
    const next = Math.max(0, ...ofDay(runId, day).map((p) => p.voided ?? 0)) + 1
    for (const p of of(runId, day)) p.voided = next
    const mark = cancels.findIndex((c) => c.runId === runId && c.tradeDate === day)
    cancels.splice(mark, 1)
    for (let i = store.notices.length - 1; i >= 0; i--) {
      const n = store.notices[i]!
      if (n.runId === runId && n.tradeDate === day && (n.kind === 'books-changed' || n.kind === 'take-profit')) store.notices.splice(i, 1)
    }
  }

  const ibDayPlanRepo = {
    async fix(parts: readonly NewIbDayPart[], log: NewIbDayLog, opts?: { again: boolean }) {
      await Promise.resolve()
      const first = parts[0]
      if (first === undefined) return null
      const again = opts?.again === true
      const stored = again ? [] : of(first.runId, first.tradeDate).map((p) => p.part)
      const has = (name: string) => parts.some((p) => p.part === name)
      if (Boolean(markOf(first.runId, first.tradeDate)) !== again || stored.some(has) || (has('limit') && stored.includes('close')) || (has('close') && !has('limit') && !stored.includes('limit'))) return null
      if (twice(parts)) return null
      checkLogKind(log.kind)
      if (again) voidDay(first.runId, first.tradeDate)
      add(parts)
      return store.addLog(log)
    },
    async listFrom(runId: number, from: string) { return rows((p) => p.runId === runId && p.tradeDate >= from) },
    async forDates(runId: number, dates: readonly string[]) { return rows((p) => p.runId === runId && dates.includes(p.tradeDate)) },
    async full(runId: number, day: string) { return of(runId, day).map(whole) },
    async voidedParts(runId: number, day: string) {
      return ofDay(runId, day).flatMap((p) => (p.voided ? [structuredClone({ ...p, voided: p.voided })] : []))
        .sort((a, b) => b.voided - a.voided || byDayThenPart(a, b))
    },
    async voidedDays(runId: number, from: string) {
      const days = new Set(plans.filter((p) => p.runId === runId && p.tradeDate >= from && p.voided).map((p) => p.tradeDate))
      return [...days].sort().map((tradeDate) => {
        const live = of(runId, tradeDate).map((p) => p.fixedAt)
        return { tradeDate, liveSince: live.length === 0 ? null : Math.max(...live) }
      })
    },
    async backfill(parts: readonly NewIbDayPart[]) {
      await Promise.resolve()
      const first = parts[0]
      if (first === undefined || of(first.runId, first.tradeDate).length > 0) return 0
      return add(parts) ? parts.length : 0
    },
  } satisfies IbDayPlanRepo

  const ibDayCancelRepo = {
    async listFrom(runId: number, from: string) {
      return cancels.filter((c) => c.runId === runId && c.tradeDate >= from).sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : 1))
        .map(({ runId: _r, ...c }) => structuredClone(c))
    },
    async get(runId: number, day: string) {
      const mark = markOf(runId, day)
      return mark === undefined ? null : structuredClone({ tradeDate: mark.tradeDate, by: mark.by })
    },
    async put(runId: number, day: string, by: IbDayCancelRow['by']) {
      if (markOf(runId, day)) return false
      cancels.push({ runId, tradeDate: day, by: { ...by } })
      return true
    },
    // One transaction, as the database has it. It writes through the repository objects, so that a test can make one write fail, and it
    // refuses the row kind and the date that the columns refuse.
    async cancel({ runId, tradeDate: day, by, row, dayHoldTo, pause, event }: IbCancelWrite) {
      const { ibRunRepo, ibHoldRepo, ibDayLogRepo } = store.repos()
      const run = store.runs.find((r) => r.id === runId)
      const kept = { holds: store.holds.length, logs: store.logs.length, cancels: cancels.length, status: run?.status, pauseCause: run?.pauseCause, holdReason: run?.holdReason }
      let restoreEvent: (() => void) | undefined
      try {
        if (event !== undefined) {
          const events = store.splitEvents?.()
          if (events === undefined) throw new Error('this IB fake was built without a split event fake (`splitEvents` of makeIbFakes)')
          restoreEvent = snapshotTables([events.events, store.holds])
          await events.splitEventRepo.open(event)
        }
        if (pause !== undefined) {
          const held = pause === 'owner' ? null : 'split-suspected'
          await ibRunRepo.updateStatus(runId, 'paused', held)
          await ibHoldRepo.insert({ runId, fromDate: day, toDate: null, reason: held ?? 'owner', ...(pause === 'owner' ? {} : pause) })
        }
        if (row === null) return null
        if (!markOf(runId, day)) await ibDayCancelRepo.put(runId, day, by)
        else if (store.logs.some((r) => r.runId === runId && r.tradeDate === day && r.kind === 'cancelled')) return null
        checkLogKind(row.kind)
        const logId = await ibDayLogRepo.insert(row)
        if (!/^\d{4}-\d\d-\d\d$/.test(dayHoldTo)) throw new Error(`date '${dayHoldTo}' is refused`)
        if (!store.holds.some((x) => x.runId === runId && isDayHoldOf(x, day))) await ibHoldRepo.insert({ runId, fromDate: day, toDate: dayHoldTo, reason: 'no-data' })
        return logId
      } catch (e) {
        restoreEvent?.()
        store.holds.length = kept.holds
        store.logs.length = kept.logs
        cancels.length = kept.cancels
        if (run) Object.assign(run, { status: kept.status, pauseCause: kept.pauseCause, holdReason: kept.holdReason })
        throw e
      }
    },
  } satisfies IbDayCancelRepo

  const unplanned = () => {
    const newest = new Map<string, IbDayLogRow>()
    for (const r of [...store.logs].sort((a, b) => a.id - b.id)) if (r.kind === 'morning' || r.kind === 'resend') newest.set(`${r.runId} ${r.tradeDate}`, r)
    return [...newest.values()].filter((r) => of(r.runId, r.tradeDate).length === 0).sort((a, b) => a.id - b.id)
      .map((r) => ({ id: r.id, runId: r.runId, tradeDate: r.tradeDate, at: store.sentAtOf(r) }))
  }

  return { ibDayPlanRepo, ibDayCancelRepo, plans, cancels, unplanned }
}
