import type { ISODate } from '@st/core'
import type { IbHoldRow } from '../src/domain/ib/repo-types'
import type {
  RepoSurface, RunPauseCause, RunStatus, SplitClosedBy, SplitEventRepo, SplitEventRow, SplitEventWrite, SplitFound,
} from '../src/domain/repo-types'

export interface FakeRunState { status: RunStatus; pauseCause: RunPauseCause | null; holdReason?: 'split-suspected' | null }
export interface SplitEventFakeDeps {
  statusOf(runId: number): FakeRunState | undefined
  setRun(runId: number, patch: Partial<FakeRunState>): void
  /** Needed only by a write that voids orders. */
  orderRepo?: Pick<RepoSurface['orderRepo'], 'listForRun' | 'setStatus'>
  /** Needed only by a write that touches holds. */
  ibHolds?: IbHoldRow[]
}

/** `statusOf` and `setRun` over the run rows a fixture holds, read on every call. Only an IB row has a hold reason. */
export function fakeRunHooks(runs: () => (FakeRunState & { id: number })[]) {
  const statusOf = (runId: number) => runs().find((r) => r.id === runId)
  return {
    statusOf,
    setRun(runId: number, { holdReason, ...patch }: Partial<FakeRunState>) {
      const run = statusOf(runId)
      if (run === undefined) return
      Object.assign(run, patch, holdReason === undefined || !('holdReason' in run) ? {} : { holdReason })
    },
  }
}

const FOUND: readonly SplitFound[] = ['missing', 'jump', 'due', 'pending', 'recorded', 'removed']
const CLOSED_BY: readonly SplitClosedBy[] = ['answered', 'resumed', 'gone']

/** Refuses what the enum columns refuse. */
export function checkSplitEvent(v: { found?: SplitFound; closedBy?: SplitClosedBy | null }): void {
  if (v.found !== undefined && !FOUND.includes(v.found)) throw new Error(`split event found '${v.found}' is refused`)
  if (v.closedBy != null && !CLOSED_BY.includes(v.closedBy)) throw new Error(`split event closed_by '${v.closedBy}' is refused`)
}

/** The split events, with the rules of `repos-split-events.ts`. `events` is the table itself and `lines` the runs' `pause_line_on`. */
export function makeSplitEventFake(deps: SplitEventFakeDeps) {
  const events: SplitEventRow[] = []
  const lines = new Map<number, ISODate>()
  let failing: number | null = null
  const find = (runId: number, day: ISODate) => events.find((e) => e.runId === runId && e.effectiveOn === day)
  const listed = (match: (e: SplitEventRow) => boolean) => events.filter(match)
    .sort((a, b) => a.runId - b.runId || (a.effectiveOn < b.effectiveOn ? -1 : 1)).map((e) => structuredClone(e))
  const refuseOnce = (runId: number) => {
    if (failing !== runId) return
    failing = null
    throw new Error(`refused: split event of run ${runId}`)
  }
  const holdsOf = () => {
    if (deps.ibHolds === undefined) throw new Error('this split event fake was built without `ibHolds`')
    return deps.ibHolds
  }

  async function voidMrRows(runId: number, day: ISODate): Promise<number[]> {
    const orders = deps.orderRepo
    if (orders === undefined) throw new Error('this split event fake was built without `orderRepo`')
    const ids = (await orders.listForRun(runId, day)).filter((o) => o.status === 'open').map((o) => o.id)
    for (const id of ids) await orders.setStatus(id, 'cancelled', 'split')
    return ids
  }

  function writeIbHold(runId: number, hold: NonNullable<SplitEventWrite['ibHold']>): void {
    const holds = holdsOf()
    if (hold === 'to-owner') {
      const open = holds.filter((h) => h.runId === runId && h.toDate === null)
      const own = open.some((h) => h.reason === 'owner')
      for (const h of open) {
        if (h.reason === 'split-suspected') Object.assign(h, own ? { toDate: h.fromDate } : { reason: 'owner', splitTrigger: null, priceBefore: null, priceAfter: null })
      }
      return
    }
    const { from, as } = hold
    const id = Math.max(0, ...holds.map((h) => h.id)) + 1
    holds.push({ id, runId, fromDate: from, toDate: null, ...(as === 'owner' ? { reason: 'owner' as const } : { reason: 'split-suspected' as const, ...as }) })
  }

  const splitEventRepo = {
    async listForRun(runId) { return listed((e) => e.runId === runId) },
    async listOpen() { return listed((e) => e.closedAt === null) },
    async open(w) {
      refuseOnce(w.runId)
      checkSplitEvent(w)
      const { runId, effectiveOn } = w
      if (w.movesFrom !== undefined && w.movesFrom !== effectiveOn) {
        const from = find(runId, w.movesFrom)
        if (from !== undefined && from.closedAt === null) {
          const there = find(runId, effectiveOn)
          if (there !== undefined) events.splice(events.indexOf(there), 1)
          if (there?.closedAt === null) {
            from.voidedIds = [...from.voidedIds, ...there.voidedIds]
            if (from.numerator === null && there.numerator !== null) Object.assign(from, { numerator: there.numerator, denominator: there.denominator, askedAt: there.askedAt })
          }
          from.effectiveOn = effectiveOn
        }
      }
      const stored = find(runId, effectiveOn)
      const voided = w.voidMrDay === undefined ? [] : await voidMrRows(runId, w.voidMrDay)
      const { numerator, denominator } = w.numerator === null && stored !== undefined ? stored : w
      const finding = { found: w.found, numerator, denominator, seen: structuredClone(w.seen) }
      let row: SplitEventRow
      if (stored !== undefined && stored.closedAt === null) {
        const askedAt = numerator === stored.numerator && denominator === stored.denominator ? stored.askedAt : null
        row = Object.assign(stored, finding, { askedAt, voidedIds: [...stored.voidedIds, ...voided] })
      } else {
        row = {
          runId, effectiveOn, ...finding, was: w.was, openedAt: w.at, toldAt: null, askedAt: null, voidedIds: voided, ordersWait: false,
          hadFills: w.hadFills, closedAt: null, closedBy: null,
        }
        if (stored !== undefined) events.splice(events.indexOf(stored), 1)
        events.push(row)
      }
      const paused = deps.statusOf(runId)?.status === 'active'
      if (paused) deps.setRun(runId, { status: 'paused', pauseCause: 'split' })
      if (paused && row.toldAt !== null) Object.assign(row, { toldAt: null, askedAt: null })
      if (w.ibHold !== undefined) writeIbHold(runId, w.ibHold)
      if (w.ibHold === 'to-owner') deps.setRun(runId, { holdReason: null })
      else if (paused) deps.setRun(runId, { holdReason: 'split-suspected' })
      return structuredClone(row)
    },
    async close(runId, effectiveOn, c) {
      checkSplitEvent(c)
      const row = find(runId, effectiveOn)
      if (row === undefined) return false
      Object.assign(row, { closedAt: c.at, closedBy: c.closedBy }, c.found === undefined ? {} : { found: c.found })
      if (c.numerator != null) Object.assign(row, { numerator: c.numerator, denominator: c.denominator })
      const run = deps.statusOf(runId)
      if (c.activate && run?.status === 'paused' && run.pauseCause === 'split') deps.setRun(runId, { status: 'active', pauseCause: null, holdReason: null })
      if (c.ibHoldEndsOn !== undefined) {
        for (const h of holdsOf()) if (h.runId === runId && h.toDate === null) h.toDate = c.ibHoldEndsOn
      }
      return true
    },
    async setTold(runId, effectiveOn, at) { const row = find(runId, effectiveOn); if (row) row.toldAt = at },
    async setAsked(runId, effectiveOn, at) { const row = find(runId, effectiveOn); if (row) row.askedAt = at },
    async setOrdersWait(runId, effectiveOn, wait) { const row = find(runId, effectiveOn); if (row) row.ordersWait = wait },
    async put(row: SplitEventRow, cause?: RunPauseCause) {
      refuseOnce(row.runId)
      checkSplitEvent(row)
      if (find(row.runId, row.effectiveOn) !== undefined) return false
      events.push(structuredClone(row))
      if (cause !== undefined && deps.statusOf(row.runId)?.status === 'paused') deps.setRun(row.runId, { pauseCause: cause })
      return true
    },
    async claimPauseLine(runId, day) {
      const before = lines.get(runId) ?? null
      if (deps.statusOf(runId) === undefined || before === day) return { claimed: false, before }
      lines.set(runId, day)
      return { claimed: true, before }
    },
    async restorePauseLine(runId, day, before) {
      if (lines.get(runId) !== day) return
      if (before === null) lines.delete(runId)
      else lines.set(runId, before)
    },
  } satisfies SplitEventRepo

  return { events, lines, splitEventRepo, failOpen: (runId: number | null) => { failing = runId } }
}
export type SplitEventFake = ReturnType<typeof makeSplitEventFake>
