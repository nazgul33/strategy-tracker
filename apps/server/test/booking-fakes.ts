import type { RunState } from '@st/core'
import type { BookingNotifier, OrderRow, PendingDecisionPatch, RepoSurface, SellAttribution } from '../src/domain/mr/booking'
import type { PendingEdit } from '../src/domain/repo-types'
import type {
  FillPatch, FillRow, InTransaction, LedgerRow, NewCapture, NewFill, NewLedgerEntry, NewOrder, NewPending, NewRun, OrderRecord, OrderStatus, PendingRow, PriceSplitRow, RunRow, RunStatus,
} from '../src/domain/repo-types'
import type { CaptureImageInsert } from '../src/db/repos-vision'
import type { PendingStrategy } from '../src/domain/vision-records-types'
import type { DecisionRecord } from '../src/domain/vision-records-types'
import { flipWithRecord } from './decision-fakes'
import { makeVisionRecordsFake } from './vision-records-fakes'
import { fakeCorrectionRepo } from './mr-fake-corrections'
import { makeRunSplitFake, runWriteOver } from './run-split-fakes'
import { fakeRunHooks, makeSplitEventFake } from './split-pause-fakes'
import { makeSplitCalendarFake } from './split-calendar-fakes'
import { fakeInsertMany } from './intake-reads-fake'
import type { IntakeCall } from '../src/domain/capture-reads'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'

// The call an intake of a test is given when the test is not about calls: its reads are written (the order evidence and the identity of a waiting row are read from them).
export const FAKE_CALL: IntakeCall = { id: 1, positionOf: () => 0 }

// created_at / ts of rows the fakes insert; the real columns default to the insert time.
export const FAKE_CREATED_AT = '2026-11-15 00:00:00'

// The row the real repo inserts for `input`: gaps default to 0, status to active, state to an empty one.
export function fakeRunRow(id: number, input: NewRun): RunRow {
  const state: RunState = input.initialRunState ?? { buckets: [], cashCents: input.poolCents, closed: [], ages: {} }
  return {
    id, strategyKey: input.strategyKey, ticker: input.ticker, name: input.name, poolCents: input.poolCents, costPpm: input.costPpm,
    buyGapPpm: input.buyGapPpm ?? 0, sellGapPpm: input.sellGapPpm ?? 0, cutLossPpm: input.cutLossPpm ?? 0,
    status: 'active', pauseCause: null, stateJson: serializeState(state), createdAt: FAKE_CREATED_AT,
  }
}

export const silentNotifier: BookingNotifier = { siblingCancelled: async () => {}, sellAttributed: async () => {}, buyRemoved: async () => {} }

export function recordingNotifier() {
  const siblings: Array<{ runId: number; order: OrderRow }> = []
  const attributions: Array<{ runId: number; attribution: SellAttribution }> = []
  const orphans: Array<{ runId: number; order: OrderRow }> = []
  const notify: BookingNotifier = {
    siblingCancelled: async (runId, order) => { siblings.push({ runId, order: { ...order } }) },
    sellAttributed: async (runId, attribution) => { attributions.push({ runId, attribution }) },
    buyRemoved: async (runId, order) => { orphans.push({ runId, order: { ...order } }) },
  }
  return { notify, siblings, attributions, orphans }
}

export function serializeState(state: RunState): string {
  return JSON.stringify(state, (_, v) => typeof v === 'bigint' ? v.toString() : v)
}
export function rehydrate(raw: any): RunState {
  const ages: Record<number, number> = {}
  for (const k of Object.keys(raw.ages ?? {})) ages[Number(k)] = raw.ages[k]
  return {
    buckets: (raw.buckets ?? []).map((b: any) => ({ ...b, buyPrice: BigInt(b.buyPrice ?? 0) })),
    cashCents: raw.cashCents,
    closed: (raw.closed ?? []).map((c: any) => ({ ...c, buyPrice: BigInt(c.buyPrice), soldPrice: BigInt(c.soldPrice) })),
    ages,
  }
}

export type FakeTable = unknown[] | Map<unknown, unknown> | Set<unknown> | Record<string, unknown>

/** A deep copy that keeps a `Buffer` a Buffer (`structuredClone` turns it into a `Uint8Array`); anything else it does not walk goes to `structuredClone`. */
function cloneTable<T>(v: T): T {
  if (Buffer.isBuffer(v)) return Buffer.from(v) as T
  if (Array.isArray(v)) return v.map(cloneTable) as T
  if (v instanceof Map) return new Map([...v].map(([k, x]) => [cloneTable(k), cloneTable(x)])) as T
  if (v instanceof Set) return new Set([...v].map(cloneTable)) as T
  if (v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneTable(x)])) as T
  return structuredClone(v)
}

/** Copies the tables now; the function it returns puts the copies back, into the very arrays, maps, sets and objects (a closure or a test may hold them). */
export function snapshotTables(tables: readonly FakeTable[]): () => void {
  const saved = tables.map((t) => cloneTable(t))
  return () => tables.forEach((t, i) => {
    const copy = saved[i]
    if (Array.isArray(t)) { t.length = 0; t.push(...(copy as unknown[])) }
    else if (t instanceof Map) { t.clear(); for (const [k, v] of copy as Map<unknown, unknown>) t.set(k, v) }
    else if (t instanceof Set) { t.clear(); for (const v of copy as Set<unknown>) t.add(v) }
    else { for (const k of Object.keys(t)) delete t[k]; Object.assign(t, copy) }
  })
}

/** `records`: the fake vision records an intake's reads are written to (default: a fresh set, as `_stores.records`). */
export function fakeRepos(records?: ReturnType<typeof makeVisionRecordsFake>) {
  const runs = new Map<number, RunRow>()
  const orders: OrderRecord[] = []
  const fills: FillRow[] = []
  const pending: PendingRow[] = []
  const captures: Array<NewCapture & { id: number }> = []
  const ledger: LedgerRow[] = []
  const captureImages: Array<CaptureImageInsert & { keep: boolean }> = []
  const recs = records ?? makeVisionRecordsFake()
  const corrections = fakeCorrectionRepo(recs)
  let runSeq = 1, orderSeq = 1, fillSeq = 1, pendingSeq = 1, captureSeq = 1, ledgerSeq = 1

  const runRepo = {
    async list() { return [...runs.values()] },
    async get(id: number) { return runs.get(id) ?? null },
    async create(input: NewRun) {
      const id = runSeq++
      const run = fakeRunRow(id, input)
      runs.set(id, run)
      if (input.initialRunState) await bucketRepo.saveState(id, input.initialRunState)
      return id
    },
    async updateStatus(id: number, status: RunStatus) { const r = runs.get(id); if (r) { r.status = status; r.pauseCause = null } },
  }
  const bucketRepo = {
    async saveState(runId: number, state: RunState) {
      const run = runs.get(runId); if (run) run.stateJson = serializeState(state)
    },
    async loadState(runId: number): Promise<RunState> {
      const run = runs.get(runId)!
      return rehydrate(JSON.parse(run.stateJson))
    },
  }
  const orderRepo = {
    async insertMany(os: NewOrder[]) { for (const o of os) { orders.push({ id: orderSeq++, ...o, skipReason: null, cancelReason: null, reportedAt: null }) } },
    async listForDate(date: string) { return orders.filter((o) => o.tradeDate === date) },
    async listOpenForDate(date: string) { return orders.filter((o) => o.tradeDate === date && o.status === 'open') },
    async listForRun(runId: number, date?: string) {
      return orders.filter((o) => o.runId === runId && (date === undefined || o.tradeDate === date))
    },
    async listForRunFrom(runId: number, fromDate: string) {
      return orders.filter((o) => o.runId === runId && o.tradeDate >= fromDate).sort((a, b) => a.id - b.id)
    },
    async get(id: number) { return orders.find((x) => x.id === id) ?? null },
    async markStale(date: string) {
      let cnt = 0
      for (const o of orders) { if (o.status === 'open' && o.tradeDate < date) { o.status = 'stale'; cnt++ } }
      return cnt
    },
    async setStatus(id: number, status: OrderStatus, cancelReason?: string | null) {
      const o = orders.find((x) => x.id === id)
      if (o) { o.status = status; if (cancelReason !== undefined) o.cancelReason = cancelReason }
    },
    async reopen(ids: number[]) { for (const o of orders) if (ids.includes(o.id)) { o.status = 'open'; o.cancelReason = null } },
    async listUnreportedStale(runId: number) { return orders.filter((o) => o.runId === runId && o.status === 'stale' && o.reportedAt === null).sort((a, b) => a.id - b.id) },
    async markReported(ids: number[]) { for (const o of orders) if (ids.includes(o.id)) o.reportedAt = FAKE_CREATED_AT },
  }
  const fillRepo = {
    async insert(fill: NewFill) { fills.push({ id: fillSeq++, ...fill }) },
    async listForRun(runId: number) {
      return fills.filter((f) => f.runId === runId).map((f) => ({ ...f })).sort((a, b) => a.id - b.id)
    },
    async update(runId: number, fillId: number, patch: FillPatch) {
      const f = fills.find((x) => x.runId === runId && x.id === fillId)
      if (f) Object.assign(f, patch)
    },
    async deleteById(runId: number, fillId: number) {
      const gi = fills.findIndex((f) => f.runId === runId && f.id === fillId)
      if (gi >= 0) fills.splice(gi, 1)
    },
    async moveToBucket(runId: number, fillIds: readonly number[], bucketIdx: number) {
      for (const f of fills) if (f.runId === runId && fillIds.includes(f.id)) f.bucketIdx = bucketIdx
    },
  }
  const insertPending = async (p: NewPending) => { const id = pendingSeq++; pending.push({ id, createdAt: FAKE_CREATED_AT, ...p }); return id }
  const pendingRepo = {
    insert: insertPending,
    insertMany: fakeInsertMany('mr', (p: NewPending): Promise<number> => pendingRepo.insert(p), recs), // through the object: a test that replaces insert is seen,
    async listPending() { return pending.filter((p) => p.status === 'pending') },
    async get(id: number) { return pending.find((p) => p.id === id) ?? null },
    async update(id: number, patch: PendingEdit): Promise<boolean> {
      const p = pending.find((x) => x.id === id)
      if (!p || p.status !== 'pending') return false
      Object.assign(p, patch)
      return true
    },
    async hasLiveForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId && p.status === 'pending') },
    async hasConfirmedForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId && p.status === 'confirmed') },
    async decide(id: number, status: 'confirmed' | 'rejected', edited?: PendingDecisionPatch, record?: DecisionRecord): Promise<boolean> {
      const p = pending.find((x) => x.id === id)
      if (!p || p.status !== 'pending') return false
      await flipWithRecord(p, status, edited, record, recs, captureImages)
      return true
    },
  }
  const captureRepo = {
    async findByHash(runId: number, hash: string) {
      const c = captures.find((x) => x.runId === runId && x.imageHash === hash)
      return c ? { id: c.id, status: c.status } : null
    },
    async setStatus(id: number, status: 'parsed' | 'unparseable', visionCallId?: number) { const c = captures.find((x) => x.id === id); if (c) { c.status = status; if (visionCallId !== undefined) c.visionCallId = visionCallId } },
    async setMasked(id: number, masked: boolean) { const c = captures.find((x) => x.id === id); if (c) c.masked = masked },
    async insert(c: NewCapture) {
      const dup = captures.some((x) => x.runId === c.runId && x.imageHash === c.imageHash)
      if (dup) return { inserted: false }
      const id = captureSeq++
      captures.push({ id, ...c })
      recs.captureRuns.set(id, c.runId)
      return { inserted: true, id }
    },
  }
  const ledgerRepo = {
    async insert(l: NewLedgerEntry) { ledger.push({ id: ledgerSeq++, ts: FAKE_CREATED_AT, ...l }) },
    async listForRun(runId: number) { return ledger.filter((l) => l.runId === runId) },
  }
  const sampleMarked = new Set<number>()
  const captureImageRepo = {
    async insertIgnore(row: CaptureImageInsert): Promise<boolean> {
      if (captureImages.some((x) => x.captureId === row.captureId)) return false
      captureImages.push({ ...row, keep: false })
      return true
    },
    async getBytes(captureId: number) {
      const r = captureImages.find((x) => x.captureId === captureId)
      return r ? { mime: r.mime, bytes: r.bytes } : null
    },
    async isKept(captureId: number) { return captureImages.some((x) => x.captureId === captureId && x.keep) },
    async existingIds(ids: number[]) { return new Set(captureImages.filter((x) => ids.includes(x.captureId)).map((x) => x.captureId)) },
    async keptIds(ids: number[]) { return new Set(captureImages.filter((x) => x.keep && ids.includes(x.captureId)).map((x) => x.captureId)) },
    async isSample(captureId: number) { return sampleMarked.has(captureId) },
    async setKeep(captureId: number) { const r = captureImages.find((x) => x.captureId === captureId); if (r) r.keep = true },
    async deleteFor(captureId: number) {
      const i = captureImages.findIndex((x) => x.captureId === captureId)
      if (i >= 0) captureImages.splice(i, 1)
    },
    async discard(captureId: number): Promise<'deleted' | 'not-found' | 'sample-marked' | 'rows-waiting'> {
      const i = captureImages.findIndex((x) => x.captureId === captureId && x.keep)
      if (i < 0) return 'not-found'
      if (sampleMarked.has(captureId)) return 'sample-marked'
      if (pending.some((p) => p.captureId === captureId && p.status === 'pending')) return 'rows-waiting'
      captureImages.splice(i, 1)
      return 'deleted'
    },
    async listKept(_strategy: PendingStrategy, limit: number) {
      return captureImages.filter((x) => x.keep && recs.decisions.some((d) => d.captureId === x.captureId)).slice(0, limit).map((x) => ({ captureId: x.captureId, mime: x.mime, byteLen: x.byteLen, createdAt: '', model: 'm', promptVersion: 'abcdef012345', masked: false, sampleMarked: false }))
    },
  }
  const splitEvents = makeSplitEventFake({ ...fakeRunHooks(() => [...runs.values()]), orderRepo })
  const runSplits = makeRunSplitFake(undefined, runWriteOver(bucketRepo, ledgerRepo, ledger), splitEvents)
  const cal = makeSplitCalendarFake()
  const priceSplits: PriceSplitRow[] = []
  const settings: Record<string, string> = {}
  const priceSplitRepo = { async listForTicker(ticker: string) { return priceSplits.filter((r) => r.ticker === ticker.toUpperCase()) } }
  const settingsRepo = { async getAll() { return { ...settings } } }
  const repos = {
    runSplitRepo: runSplits.runSplitRepo, splitEventRepo: splitEvents.splitEventRepo, priceSplitRepo, splitCalendarRepo: cal.splitCalendarRepo, settingsRepo,
    // No split waits, no close is stored and there is no IB run here.
    priceSplitPendingRepo: { async list(_ticker: string) { return [] } },
    priceHistoryRepo: { async listForTicker(_ticker: string, _from?: string) { return [] } },
    ibRefPriceRepo: { async get(_ticker: string, _tradeDate: string) { return null } },
    ibCorrectionRepo: { async listForRun(_runId: number) { return [] } },
    ibCycleRepo: { async listForRun(_runId: number) { return [] }, async latest(_runId: number) { return null } },
    runRepo, bucketRepo, orderRepo, fillRepo, pendingRepo, correctionRepo: corrections.repo, captureRepo, ledgerRepo, captureImageRepo, captureReadRepo: recs.captureReadRepo,
    brokerEvidenceRepo: fakeBrokerEvidenceRepo([]),
    notificationRepo: { async insert(_n: unknown) {} },
  } satisfies RepoSurface
  // The real one is a database transaction: a copy of every table before `fn`, put back in place when `fn` throws. Ids already handed out stay used, as auto-increments do.
  const tables: FakeTable[] = [
    runs, orders, fills, pending, captures, ledger, captureImages, sampleMarked, settings, priceSplits,
    corrections.store, runSplits.answers, runSplits.asks, splitEvents.events, splitEvents.lines, cal.rows, recs.calls, recs.reads, recs.decisions, recs.captureRuns,
  ]
  const inTransaction: InTransaction = async (fn) => {
    const restore = snapshotTables(tables)
    try {
      return await fn(repos)
    } catch (e) {
      restore()
      throw e
    }
  }
  return {
    repos,
    inTransaction,
    splitEvents,
    _stores: { runSplits, cal, priceSplits, settings, runs, orders, fills, pending, captures, ledger, corrections: corrections.store, captureImages, sampleMarked, records: recs },
  }
}
