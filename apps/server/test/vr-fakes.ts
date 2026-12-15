import { VALUE_REBALANCING } from '@st/strategies/value-rebalancing'
import type { RunStatus } from '../src/domain/repo-types'
import {
  VR_REJECTED_LIMIT, VrNameTakenError, VrPendingChangedError, type VrConfirmReplacing,
  type NewVrCashMove, type NewVrCycle, type NewVrFill, type NewVrRun, type SharedRunRepo, type SharedRunRow, type VrCashMoveRow, type VrCashPatch,
  type VrCashRepo, type VrCycleRepo, type VrCycleRow, type VrFillPatch, type VrFillRepo, type VrFillRow, type VrPendingPatch, type VrPendingRepo, type VrPendingRow, type VrPendingStatus, type NewVrPending,
  type VrRepos, type VrRunRepo, type VrRunRow, type VrDayNoticeRepo, type VrDayNoticeKind, type VrIdempotencyRepo, type VrIdempotencyRow, type VrIdempotencyWrite,
  type NewVrShown, type VrCaptureShown, type VrCaptureShownRepo, type VrShownRow,
} from '../src/domain/vr/repo-types'
import type { ISODate } from '@st/core'
import type { VrSettings } from '@st/strategies/value-rebalancing'
import { FAKE_CREATED_AT } from './booking-fakes'
import { linkReads } from '../src/domain/capture-reads'
import type { DecisionRecord, IntakeReads, NewVisionDecision } from '../src/domain/vision-records-types'
import type { KeepImages } from './decision-fakes'
import { FAKE_TX, type makeVisionRecordsFake } from './vision-records-fakes'
import { makeWriteDay } from './vr-fakes-write-day'
import type { Expect, IsNever, ArityMismatches } from './type-assert'

// VR run ids start above every run id the host fakes hand out or tests pick by hand.
export const VR_FAKE_RUN_ID_BASE = 100_000

// One counter per table, never lowered: a deleted row's id is not handed out again, as the database's auto-increment does
// (a row a test pushes by hand with its own id moves the counter past it).
const idCounter = () => {
  let last = 0
  return (rows: { id: number }[]) => (last = Math.max(last, ...rows.map((r) => r.id)) + 1)
}
const byDateThenId = <T extends { id: number }>(date: (r: T) => string) => (a: T, b: T) => (date(a) < date(b) ? -1 : date(a) > date(b) ? 1 : a.id - b.id)

/** The fake vision records a VR intake and its decisions write to; `decisions` is rolled back with a failed transaction. */
export type VrRecords = Pick<ReturnType<typeof makeVisionRecordsFake>, 'captureReadRepo' | 'visionDecisionRepo' | 'decisions'>

/**
 * In-memory VR repositories. `otherRuns` is read on every call, so rows a test pushes later are found. `records` and `images` are what an intake's
 * reads and a decision's record are written to: a decision does what the real repo does in one transaction (the flip, the fill, the decision and the
 * keep flag), and when a step throws none of them is left.
 */
export function makeVrFakes(opts: { otherRuns?: () => SharedRunRow[]; records?: VrRecords; images?: KeepImages } = {}) {
  const other = opts.otherRuns ?? (() => [])
  const { records, images = [] } = opts
  const runs: VrRunRow[] = []
  const cycles: VrCycleRow[] = []
  const fills: VrFillRow[] = []
  const cash: VrCashMoveRow[] = []
  const pending: VrPendingRow[] = []
  const shown: VrShownRow[] = []
  const dayNotices = new Set<string>()
  const idempotency: (VrIdempotencyRow & { runId: number; key: string })[] = []
  const nextCycleId = idCounter(), nextFillId = idCounter(), nextCashId = idCounter(), nextPendingId = idCounter()

  const sharedRunRepo = {
    async getMany(ids: number[]) {
      if (ids.length === 0) return []
      return [...other(), ...runs].filter((r) => ids.includes(r.id)).sort((a, b) => a.id - b.id)
        .map((r): SharedRunRow => ({ id: r.id, strategyKey: r.strategyKey, ticker: r.ticker, name: r.name, costPpm: r.costPpm, status: r.status, createdAt: r.createdAt }))
    },
  } satisfies SharedRunRepo

  const vrRunRepo = {
    async list() { return runs.map((r) => ({ ...r })).sort((a, b) => a.id - b.id) },
    async get(id: number) { const r = runs.find((x) => x.id === id); return r ? { ...r } : null },
    async create(input: NewVrRun) {
      if (other().some((r) => r.name === input.name) || runs.some((r) => r.name === input.name)) throw new VrNameTakenError(input.name)
      const id = Math.max(VR_FAKE_RUN_ID_BASE, ...runs.map((r) => r.id), ...other().map((r) => r.id)) + 1
      runs.push({
        id, strategyKey: VALUE_REBALANCING, ticker: input.ticker, name: input.name, costPpm: input.costPpm, status: 'active', createdAt: FAKE_CREATED_AT,
        g: input.g, formula: input.formula, bandPpm: input.bandPpm, spendLimitPpm: input.spendLimitPpm, cycleDepositCents: input.cycleDepositCents,
        initialVCents: input.initialVCents,
      })
      cash.push({ id: nextCashId(cash), runId: id, kind: 'open', amountCents: input.openingCashCents, movedOn: input.openedOn, note: null, cycleId: null, createdAt: FAKE_CREATED_AT })
      return id
    },
    async updateStatus(id: number, status: RunStatus) { const r = runs.find((x) => x.id === id); if (r) r.status = status },
    async updateSettings(id: number, v: VrSettings) {
      const r = runs.find((x) => x.id === id)
      if (r) Object.assign(r, { g: v.g, formula: v.formula, bandPpm: v.bandPpm, spendLimitPpm: v.spendLimitPpm, cycleDepositCents: v.cycleDepositCents })
    },
  } satisfies VrRunRepo

  const vrCycleRepo = {
    async listForRun(runId: number) { return cycles.filter((c) => c.runId === runId).sort((a, b) => a.seq - b.seq).map((c) => ({ ...c })) },
    async latest(runId: number) {
      const rows = cycles.filter((c) => c.runId === runId).sort((a, b) => b.seq - a.seq)
      return rows[0] ? { ...rows[0] } : null
    },
    async open(cycle: NewVrCycle, deposit: Omit<NewVrCashMove, 'cycleId'> | null) {
      if (cycles.some((c) => c.runId === cycle.runId && c.seq === cycle.seq)) throw new Error('duplicate (runId, seq)')
      const id = nextCycleId(cycles)
      const row = { ...cycle, id, createdAt: FAKE_CREATED_AT }
      cycles.push(row)
      if (deposit) cash.push({ ...deposit, cycleId: id, id: nextCashId(cash), createdAt: FAKE_CREATED_AT })
      return { ...row }
    },
  } satisfies VrCycleRepo

  const vrFillRepo = {
    async listForRun(runId: number) { return fills.filter((f) => f.runId === runId).sort(byDateThenId((f) => f.filledOn)).map((f) => ({ ...f })) },
    async get(runId: number, id: number) { const f = fills.find((x) => x.id === id && x.runId === runId); return f ? { ...f } : null },
    async insert(f: NewVrFill, idem?: VrIdempotencyWrite) {
      const id = nextFillId(fills)
      fills.push({ ...f, orderPrice: f.orderPrice ?? null, orderType: f.orderType ?? null, orderedShares: f.orderedShares ?? null, orderTime: f.orderTime ?? null, id, createdAt: FAKE_CREATED_AT })
      if (idem) idempotency.push({ runId: f.runId, key: idem.key, route: idem.route, bodyHash: idem.bodyHash, entityId: id, createdAt: new Date() })
      return id
    },
    async update(runId: number, id: number, p: VrFillPatch) {
      const f = fills.find((x) => x.id === id && x.runId === runId)
      if (f) Object.assign(f, { side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn }, p.orderPrice === undefined ? {} : { orderPrice: p.orderPrice })
    },
    async deleteById(runId: number, id: number) {
      const i = fills.findIndex((x) => x.id === id && x.runId === runId)
      if (i >= 0) fills.splice(i, 1)
    },
  } satisfies VrFillRepo

  const vrCashRepo = {
    async listForRun(runId: number) { return cash.filter((m) => m.runId === runId).sort(byDateThenId((m) => m.movedOn)).map((m) => ({ ...m })) },
    async get(runId: number, id: number) { const m = cash.find((x) => x.id === id && x.runId === runId); return m ? { ...m } : null },
    async insert(m: NewVrCashMove, idem?: VrIdempotencyWrite) {
      const id = nextCashId(cash)
      cash.push({ ...m, id, createdAt: FAKE_CREATED_AT })
      if (idem) idempotency.push({ runId: m.runId, key: idem.key, route: idem.route, bodyHash: idem.bodyHash, entityId: id, createdAt: new Date() })
      return id
    },
    async update(runId: number, id: number, p: VrCashPatch) {
      const m = cash.find((x) => x.id === id && x.runId === runId)
      if (m) Object.assign(m, { amountCents: p.amountCents, movedOn: p.movedOn, note: p.note })
    },
    async deleteById(runId: number, id: number) {
      const i = cash.findIndex((x) => x.id === id && x.runId === runId)
      if (i >= 0) cash.splice(i, 1)
    },
  } satisfies VrCashRepo

  // A row whose confirm insert is still running reads pending, as it does in the database until the transaction commits; a second write finds it taken.
  const confirming = new Set<number>()
  const findPending = (runId: number, id: number) => pending.find((p) => p.id === id && p.runId === runId && p.status === 'pending' && !confirming.has(p.id))
  const insertRows = (rows: NewVrPending[]) => rows.map((r) => {
    const id = nextPendingId(pending)
    pending.push({ ...r, dupKind: r.dupKind ?? null, dupOn: r.dupOn ?? null, dupShares: r.dupShares ?? null, dupOrderPrice: r.dupOrderPrice ?? null, orderType: r.orderType ?? null, orderedShares: r.orderedShares ?? null, orderTime: r.orderTime ?? null, id, status: 'pending', createdAt: FAKE_CREATED_AT })
    return id
  })
  const checkDecision = (runId: number, d: NewVisionDecision | null) => {
    if (d !== null && d.runId !== runId) throw new Error(`decision of run ${d.runId} given for run ${runId}`)
  }
  /** Writes the decision and raises the keep flag; a screenshot that is gone leaves nothing to keep, and the decision is written all the same. */
  const writeRec = async (rec: DecisionRecord) => {
    if (rec.decision !== null && records !== undefined) await records.visionDecisionRepo.insert(FAKE_TX, rec.decision)
    if (rec.keepCaptureId !== null) for (const i of images) if (i.captureId === rec.keepCaptureId) i.keep = true
  }
  /** What a failed transaction puts back: the decisions and the keep flags as they are now. */
  const snapshot = () => {
    const saved = records === undefined ? [] : [...records.decisions]
    const kept = images.map((i) => i.keep)
    return () => {
      if (records !== undefined) records.decisions.splice(0, records.decisions.length, ...saved)
      images.forEach((i, n) => { i.keep = kept[n]! })
    }
  }
  const vrPendingRepo = {
    async listForRun(runId: number, status?: VrPendingStatus) {
      return pending.filter((p) => p.runId === runId && (status === undefined || p.status === status)).sort(byDateThenId((p) => p.filledOn)).map((p) => ({ ...p }))
    },
    async get(runId: number, id: number) { const p = pending.find((x) => x.id === id && x.runId === runId); return p ? { ...p } : null },
    async insertMany(rows: NewVrPending[]) { return insertRows(rows) },
    async insertCapture(rows: NewVrPending[], recs: VrCaptureShown[], reads?: IntakeReads) {
      const bad = recs.find((r) => r.pendingIndex !== undefined && (!Number.isInteger(r.pendingIndex) || r.pendingIndex < 0 || r.pendingIndex >= rows.length))
      if (bad) throw new Error(`insertCapture: pendingIndex ${bad.pendingIndex} is outside the ${rows.length} rows`)
      const resolved = (ids: number[]) => recs.map((r) => shownRow(r.pendingIndex === undefined ? r : { ...r, pendingId: ids[r.pendingIndex]! }))
      // The records are checked before the first write, so a throw leaves everything as it was, as the database transaction does.
      if (resolved(rows.map((_, i) => i + 1)).some((r) => r.fillId === null && r.pendingId === null)) throw new Error('insertCapture: a shown record needs a fillId or a pendingId')
      const [rowsBefore, shownBefore] = [pending.length, shown.length]
      const ids = insertRows(rows)
      shown.push(...resolved(ids))
      if (reads !== undefined && records !== undefined) {
        try {
          await records.captureReadRepo.insertMany(FAKE_TX, linkReads('vr', ids, reads))
        } catch (e) {
          pending.splice(rowsBefore)
          shown.splice(shownBefore)
          throw e
        }
      }
      return ids
    },
    async update(runId: number, id: number, p: VrPendingPatch) {
      const r = findPending(runId, id)
      if (!r) return false
      Object.assign(r, { side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn })
      if (p.orderPrice !== undefined) r.orderPrice = p.orderPrice
      if (p.dateRead !== undefined) r.dateRead = p.dateRead
      if (p.dupPrice !== undefined) Object.assign(r, { dupPrice: p.dupPrice, dupKind: p.dupKind ?? null, dupOn: p.dupOn ?? null, dupShares: p.dupShares ?? null, dupOrderPrice: p.dupOrderPrice ?? null })
      return true
    },
    async confirm(runId: number, id: number, fill: NewVrFill, record: DecisionRecord) {
      if (fill.runId !== runId) throw new Error(`confirm: fill.runId ${fill.runId} differs from runId ${runId}`)
      checkDecision(runId, record.decision)
      const r = findPending(runId, id)
      if (!r) return null
      confirming.add(r.id) // before the first await, so a second write started now finds the row taken
      const restore = snapshot()
      try {
        await writeRec(record)
        const fillId = await vrFillRepo.insert(fill) // through the object: a test that makes insert throw leaves the row pending
        r.status = 'confirmed'
        return fillId
      } catch (e) {
        restore()
        throw e
      } finally {
        confirming.delete(r.id)
      }
    },
    async confirmReplacing({ runId, rowIds, deleteFillIds, fills: add, records: recs }: VrConfirmReplacing) {
      if (add.some((f) => f.runId !== runId)) throw new Error(`confirmReplacing: a fill of another run than ${runId}`)
      if (!Array.isArray(recs) || recs.length !== rowIds.length) throw new Error(`confirmReplacing: ${recs?.length ?? 'no'} records for ${rowIds.length} rows`)
      for (const r of recs) checkDecision(runId, r.decision)
      const rows = rowIds.map((id) => findPending(runId, id))
      if (new Set(rowIds).size !== rowIds.length || new Set(deleteFillIds).size !== deleteFillIds.length) throw new VrPendingChangedError()
      if (rows.some((r) => !r) || deleteFillIds.some((id) => !fills.some((f) => f.id === id && f.runId === runId))) throw new VrPendingChangedError()
      // All checks are done before the first write, so a throw leaves everything as it was, as the database transaction does.
      for (const id of deleteFillIds) await vrFillRepo.deleteById(runId, id)
      const ids: number[] = []
      for (const f of add) ids.push(await vrFillRepo.insert(f))
      const restore = snapshot()
      try {
        for (const rec of recs) await writeRec(rec)
      } catch (e) {
        restore()
        throw e
      }
      for (const r of rows) r!.status = 'confirmed'
      return ids
    },
    writeDay: makeWriteDay({ fills, vrFillRepo, findPending, checkDecision, writeRec, snapshot }),
    async reject(runId: number, id: number, record: DecisionRecord) {
      checkDecision(runId, record.decision)
      const r = findPending(runId, id)
      if (!r) return false
      const restore = snapshot()
      try {
        await writeRec(record)
      } catch (e) {
        restore()
        throw e
      }
      r.status = 'rejected'
      return true
    },
    async bringBack(row: NewVrPending, readId: number) {
      if (records === undefined) throw new Error('bringBack needs the records')
      const [id] = insertRows([row])
      try {
        await records.captureReadRepo.update(FAKE_TX, readId, { disposition: 'row', pendingStrategy: 'vr', pendingId: id! })
      } catch (e) {
        pending.pop()
        throw e
      }
      return id!
    },
    async restore(runId: number, id: number) {
      const r = pending.find((p) => p.id === id && p.runId === runId && p.status === 'rejected')
      if (!r) return false
      r.status = 'pending'
      return true
    },
    async listRejected(runId: number, sinceDate: ISODate | null) {
      return pending.filter((p) => p.runId === runId && p.status === 'rejected' && (sinceDate === null || p.filledOn >= sinceDate || p.createdAt >= `${sinceDate} 00:00:00`))
        .sort((a, b) => (a.filledOn === b.filledOn ? b.id - a.id : a.filledOn < b.filledOn ? 1 : -1)).slice(0, VR_REJECTED_LIMIT).map((p) => ({ ...p }))
    },
    async countPending(runId: number) { return pending.filter((p) => p.runId === runId && p.status === 'pending').length },
    async hasPendingForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId && p.status === 'pending') },
    async hasAnyForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId) },
  } satisfies VrPendingRepo

  const shownRow = (r: NewVrShown): VrShownRow =>
    ({ captureId: r.captureId, runId: r.runId, filledOn: r.filledOn, side: r.side, fillId: r.fillId ?? null, pendingId: r.pendingId ?? null, updates: r.updates ?? false })
  const vrCaptureShownRepo = {
    async insertMany(rows: NewVrShown[]) { for (const r of rows) shown.push(shownRow(r)) },
    async listForRun(runId: number, from?: ISODate) {
      return shown.map((r, i) => ({ r, i })).filter(({ r }) => r.runId === runId && (from === undefined || r.filledOn >= from))
        .sort((a, b) => (a.r.filledOn < b.r.filledOn ? -1 : a.r.filledOn > b.r.filledOn ? 1 : a.i - b.i)).map(({ r }) => ({ ...r }))
    },
  } satisfies VrCaptureShownRepo

  const noticeKey = (runId: number, day: ISODate, kind: VrDayNoticeKind) => `${runId}|${day}|${kind}`
  const vrDayNoticeRepo = {
    async has(runId: number, day: ISODate, kind: VrDayNoticeKind) { return dayNotices.has(noticeKey(runId, day, kind)) },
    async put(runId: number, day: ISODate, kind: VrDayNoticeKind) { dayNotices.add(noticeKey(runId, day, kind)) },
    async drop(runId: number, day: ISODate, kind: VrDayNoticeKind) { dayNotices.delete(noticeKey(runId, day, kind)) },
  } satisfies VrDayNoticeRepo

  const vrIdempotencyRepo = {
    async get(runId: number, key: string) {
      const r = idempotency.find((x) => x.runId === runId && x.key === key)
      return r ? { route: r.route, bodyHash: r.bodyHash, entityId: r.entityId, createdAt: r.createdAt } : null
    },
    async sweep(olderThan: Date) {
      const keep = idempotency.filter((x) => x.createdAt.getTime() >= olderThan.getTime())
      const n = idempotency.length - keep.length
      idempotency.splice(0, idempotency.length, ...keep)
      return n
    },
  } satisfies VrIdempotencyRepo

  return { repos: { sharedRunRepo, vrRunRepo, vrCycleRepo, vrFillRepo, vrCashRepo, vrPendingRepo, vrDayNoticeRepo, vrIdempotencyRepo, vrCaptureShownRepo }, runs, cycles, fills, cash, pending, shown, dayNotices, idempotency }
}

type _vr = Expect<IsNever<ArityMismatches<ReturnType<typeof makeVrFakes>['repos'], VrRepos & { sharedRunRepo: SharedRunRepo }>>>
