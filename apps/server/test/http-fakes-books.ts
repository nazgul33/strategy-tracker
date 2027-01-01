import type { HttpRepoSurface } from '../src/http/app'
import type { FillRow, LedgerRow, NewOrder, NewPending, NotificationRow, OrderRecord, OrderStatus, PendingRow } from '../src/domain/repo-types'
import { FAKE_CREATED_AT } from './booking-fakes'
import { fakeInsertMany } from './intake-reads-fake'
import { flipWithRecord, type KeepImages } from './decision-fakes'
import type { makeVisionRecordsFake } from './vision-records-fakes'

// The in-memory books of the HTTP fakes: orders, fills, pending rows, the ledger, notifications, settings and pool edits.
export function makeBookFakes(records: Pick<ReturnType<typeof makeVisionRecordsFake>, 'captureReadRepo' | 'visionDecisionRepo'> | undefined, images: KeepImages) {
  const poolEdits: Array<{ id: number; runId: number; poolCents: number }> = []
  const fills: FillRow[] = []
  const ledger: LedgerRow[] = []
  const orders: OrderRecord[] = []
  const pending: PendingRow[] = []
  const notifications: NotificationRow[] = []
  const settings: Record<string, string> = {}
  const orderRepo = {
    async insertMany(os: NewOrder[]) { for (const o of os) orders.push({ id: orders.length + 1, ...o, skipReason: null, cancelReason: null, reportedAt: null }) },
    async listForDate(date: string) { return orders.filter((o) => o.tradeDate === date) },
    async listOpenForDate(date: string) { return orders.filter((o) => o.tradeDate === date && o.status === 'open') },
    async markStale(date: string) { let c = 0; for (const o of orders) if (o.status === 'open' && o.tradeDate < date) { o.status = 'stale'; c++ } return c },
    async get(id: number) { return orders.find((x) => x.id === id) ?? null },
    async setStatus(id: number, status: OrderStatus, cancelReason?: string | null) {
      const o = orders.find((x) => x.id === id)
      if (o) { o.status = status; if (cancelReason !== undefined) o.cancelReason = cancelReason }
    },
    async listForRun(runId: number, date?: string) {
      let out = orders.filter((o) => o.runId === runId)
      if (date) out = out.filter((o) => o.tradeDate === date)
      return out
    },
    async listForRunFrom(runId: number, fromDate: string) {
      return orders.filter((o) => o.runId === runId && o.tradeDate >= fromDate).sort((a, b) => a.id - b.id)
    },
    async reopen(ids: number[]) { for (const o of orders) if (ids.includes(o.id)) { o.status = 'open'; o.cancelReason = null } },
    async listUnreportedStale(runId: number) { return orders.filter((o) => o.runId === runId && o.status === 'stale' && o.reportedAt === null).sort((a, b) => a.id - b.id) },
    async markReported(ids: number[]) { for (const o of orders) if (ids.includes(o.id)) o.reportedAt = FAKE_CREATED_AT },
  } satisfies HttpRepoSurface['orderRepo']
  const fillRepo = {
    async insert(f) { fills.push({ id: fills.length + 1, ...f }) },
    async listForRun(runId: number) { return fills.filter((f) => f.runId === runId) },
    async update(runId, fillId, patch) {
      const gi = fills.findIndex((x) => x.runId === runId && x.id === fillId)
      if (gi < 0) throw new Error('no fill')
      fills[gi] = { ...fills[gi], ...patch }
    },
    async deleteById(runId: number, fillId: number) {
      const gi = fills.findIndex((x) => x.runId === runId && x.id === fillId)
      if (gi >= 0) fills.splice(gi, 1)
    },
    async moveToBucket(runId: number, fillIds: readonly number[], bucketIdx: number) {
      for (const f of fills) if (f.runId === runId && fillIds.includes(f.id)) f.bucketIdx = bucketIdx
    },
  } satisfies HttpRepoSurface['fillRepo']
  const insertPending = async (p: NewPending) => { const id = pending.length + 1; pending.push({ id, createdAt: FAKE_CREATED_AT, ...p }); return id }
  const pendingRepo = {
    insert: insertPending,
    insertMany: fakeInsertMany('mr', (p: NewPending): Promise<number> => pendingRepo.insert(p), records), // through the object: a test that replaces insert is seen,
    async listPending() { return pending.filter((p) => p.status === 'pending') },
    async hasLiveForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId && p.status === 'pending') },
    async hasConfirmedForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId && p.status === 'confirmed') },
    async decide(id, status, edited?, record?) {
      const p = pending.find((x) => x.id === id); if (!p || p.status !== 'pending') return false
      await flipWithRecord(p, status, edited, record, records, images)
      return true
    },
    async get(id: number) { return pending.find((x) => x.id === id) ?? null },
    async update(id: number, patch) {
      const p = pending.find((x) => x.id === id)
      if (!p || p.status !== 'pending') return false
      Object.assign(p, patch)
      return true
    },
  } satisfies HttpRepoSurface['pendingRepo']
  const captureRepo = { async findByHash(_runId: number, _hash: string) { return null }, async setStatus(_id, _status, _visionCallId) {}, async setMasked(_id, _masked) {}, async insert(_c) { return { inserted: true, id: 1 } } } satisfies HttpRepoSurface['captureRepo']
  const ledgerRepo = {
    async insert(l) { ledger.push({ id: ledger.length + 1, ts: FAKE_CREATED_AT, ...l }) },
    async listForRun(runId: number) { return ledger.filter((l) => l.runId === runId) },
  } satisfies HttpRepoSurface['ledgerRepo']
  const notificationRepo = {
    async insert(n) { notifications.push({ id: notifications.length + 1, sentAt: FAKE_CREATED_AT, ...n }) },
    async listForRun(runId: number) { return notifications.filter((n) => n.runId === runId) },
    async listBefore(before: number | null, limit: number) { return notifications.filter((n) => before === null || n.id < before).sort((a, b) => b.id - a.id).slice(0, limit) },
  } satisfies HttpRepoSurface['notificationRepo']
  const settingsRepo = {
    async getAll() { return { ...settings } },
    async set(key: string, value: string) { settings[key] = value },
    async remove(key: string) { delete settings[key] },
    async setMany(sets: Record<string, string>, removes: string[] = []) {
      for (const [k, v] of Object.entries(sets)) settings[k] = v
      for (const k of removes) delete settings[k]
    },
  } satisfies HttpRepoSurface['settingsRepo']
  const poolEditRepo = {
    async insert(input: { runId: number; poolCents: number }) { poolEdits.push({ id: poolEdits.length + 1, ...input }) },
  } satisfies HttpRepoSurface['poolEditRepo']
  return { poolEdits, fills, ledger, orders, pending, notifications, settings, orderRepo, fillRepo, pendingRepo, captureRepo, ledgerRepo, notificationRepo, settingsRepo, poolEditRepo }
}
