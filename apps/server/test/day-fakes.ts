import type { RunState } from '@st/core'
import type { DayRepoSurface, NewNotification, NewOrder, NewRun, NotificationRow, OrderRecord, OrderStatus, RunRow, RunStatus } from '../src/domain/repo-types'
import { fakeCorrectionRepo } from './mr-fake-corrections'
import { fakeRunRow, rehydrate, serializeState, FAKE_CREATED_AT } from './booking-fakes'
import { makeChoiceFakes } from './capture-choice-fakes'
import { makeVrFakes } from './vr-fakes'
import { makeIbFakes } from './ib-fakes'
import { normTicker } from '../src/db/repos-bars'
import { makePriceSplitFake } from './price-split-fakes'
import { makeRunSplitFake, runWriteOver } from './run-split-fakes'
import { fakeRunHooks, makeSplitEventFake } from './split-pause-fakes'
import type { Expect, IsNever, ArityMismatches } from './type-assert'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'

export function makeRepos() {
  const runs: RunRow[] = []
  const orders: OrderRecord[] = []
  const notifications: NotificationRow[] = []
  let orderSeq = 1
  const runRepo = {
    async list() { return runs },
    async get(id: number) { return runs.find((r) => r.id === id) ?? null },
    async create(input: NewRun) { const id = runs.length + 1; runs.push(fakeRunRow(id, input)); return id },
    async updateStatus(id: number, s: RunStatus) { const r = runs.find((x) => x.id === id); if (r) { r.status = s; r.pauseCause = null } },
  }
  const bucketRepo = {
    async loadState(runId: number) { return rehydrate(JSON.parse(runs.find((x) => x.id === runId)!.stateJson)) },
    async saveState(runId: number, state: RunState) { runs.find((x) => x.id === runId)!.stateJson = serializeState(state) },
    // calls through the repo objects: the run-lock tests patch their methods
    async saveStateWithOrders(runId: number, state: RunState, os: NewOrder[]) {
      await orderRepo.insertMany(os)
      await bucketRepo.saveState(runId, state)
    },
  }
  const orderRepo = {
    async insertMany(os: NewOrder[]) { for (const o of os) orders.push({ id: orderSeq++, ...o, skipReason: null, cancelReason: null, reportedAt: null }) },
    async listForDate(d: string) { return orders.filter((o) => o.tradeDate === d) },
    async listOpenForDate(d: string) { return orders.filter((o) => o.tradeDate === d && o.status === 'open') },
    async listForRun(runId: number, d?: string) { return orders.filter((o) => o.runId === runId && (d === undefined || o.tradeDate === d)) },
    async listForRunFrom(runId: number, fromDate: string) { return orders.filter((o) => o.runId === runId && o.tradeDate >= fromDate).sort((a, b) => a.id - b.id) },
    async get(id: number) { return orders.find((x) => x.id === id) ?? null },
    async markStale(d: string) { let c = 0; for (const o of orders) if (o.status === 'open' && o.tradeDate < d) { o.status = 'stale'; c++ } return c },
    async setStatus(id: number, s: OrderStatus, cancelReason?: string | null) { const o = orders.find((x) => x.id === id); if (o) { o.status = s; if (cancelReason !== undefined) o.cancelReason = cancelReason } },
    async reopen(ids: number[]) { for (const o of orders) if (ids.includes(o.id)) { o.status = 'open'; o.cancelReason = null } },
    async listUnreportedStale(runId: number) { return orders.filter((o) => o.runId === runId && o.status === 'stale' && o.reportedAt === null).sort((a, b) => a.id - b.id) },
    async markReported(ids: number[]) { for (const o of orders) if (ids.includes(o.id)) o.reportedAt = FAKE_CREATED_AT },
  }
  const notificationRepo = {
    async insert(n: NewNotification) { notifications.push({ id: notifications.length + 1, sentAt: FAKE_CREATED_AT, ...n }) },
  }
  const ibFakes = makeIbFakes({ otherRuns: () => [...runs, ...vrFakes.runs], splitEvents: () => splitEvents })
  const vrFakes = makeVrFakes({ otherRuns: () => [...runs, ...ibFakes.runs] })
  const choiceFakes = makeChoiceFakes()
  const priceHistory: { ticker: string; tradeDate: string; close: bigint; high?: bigint }[] = []
  const priceHistoryRepo = {
    async listForTicker(ticker: string, from?: string) {
      const t = normTicker(ticker)
      return priceHistory.filter((r) => r.ticker === t && (!from || r.tradeDate >= from)).sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : 1))
        .map((r) => ({ ...r, high: r.high ?? null }))
    },
    async oldestDate(ticker: string): Promise<string | null> { return (await priceHistoryRepo.listForTicker(ticker))[0]?.tradeDate ?? null },
    async latestDate(ticker: string): Promise<string | null> { return (await priceHistoryRepo.listForTicker(ticker)).at(-1)?.tradeDate ?? null },
  }
  const { priceSplits, priceSplitRepo, priceSplitPendingRepo } = makePriceSplitFake(priceHistory, undefined, ibFakes.closeIn, ibFakes.answers)
  const ledgerRepo = { insert: async (_l) => {}, listForRun: async (_runId) => [] } satisfies DayRepoSurface['ledgerRepo']
  const splitEvents = makeSplitEventFake({ ...fakeRunHooks(() => [...runs, ...vrFakes.runs, ...ibFakes.runs]), orderRepo, ibHolds: ibFakes.holds })
  const runSplits = makeRunSplitFake(undefined, runWriteOver(bucketRepo, ledgerRepo, []), splitEvents)
  const repos = {
    runSplitRepo: runSplits.runSplitRepo, splitEventRepo: splitEvents.splitEventRepo, settingsRepo: { getAll: async () => ({}) }, ...vrFakes.repos, ...ibFakes.repos, priceHistoryRepo, priceSplitRepo, priceSplitPendingRepo, captureChoiceRepo: choiceFakes.captureChoiceRepo, runRepo, bucketRepo, orderRepo, notificationRepo, correctionRepo: fakeCorrectionRepo().repo,
    fillRepo: { insert: async (_fill) => {}, async listForRun(_runId) { return [] } },
    pendingRepo: { insert: async (_p) => 1, insertMany: async (rows, _reads) => rows.map((_, i) => i + 1), update: async (_id, _patch) => false, listPending: async () => [], hasLiveForCapture: async (_captureId) => false, hasConfirmedForCapture: async (_captureId) => false, decide: async (_id, _status, _edited?, _record?) => false },
    captureRepo: { findByHash: async (_runId, _hash) => null, setStatus: async (_id, _status, _visionCallId) => {}, setMasked: async (_id, _masked) => {}, insert: async (_c) => ({ inserted: true, id: 1 }) },
    captureImageRepo: { insertIgnore: async (_row) => true, getBytes: async (_captureId) => null, isKept: async (_captureId) => false, setKeep: async (_captureId) => {}, deleteFor: async (_captureId) => {}, isSample: async (_captureId) => false, discard: async (_captureId) => 'not-found', listKept: async (_strategy, _limit) => [] },
    captureReadRepo: { forPending: async (_strategy, _ids) => new Map(), forCorrection: async (_correctionId) => [], hasListedSetAside: async (_captureId, _today) => false },
    brokerEvidenceRepo: fakeBrokerEvidenceRepo([]),
    ledgerRepo,
  } satisfies DayRepoSurface
  const { runs: vrRuns, cycles: vrCycles, fills: vrFills, cash: vrCash, pending: vrPending, dayNotices: vrDayNotices, idempotency: vrIdempotency } = vrFakes
  const { runs: ibRuns, cycles: ibCycles, fills: ibFills, corrections: ibCorrections, holds: ibHolds, refs: ibRefs, logs: ibLogs } = ibFakes
  return {
    repos, runs, orders, notifications, priceHistory, priceSplits, runSplits, splitEvents,
    vr: { runs: vrRuns, cycles: vrCycles, fills: vrFills, cash: vrCash, pending: vrPending, dayNotices: vrDayNotices, idempotency: vrIdempotency },
    ib: { runs: ibRuns, cycles: ibCycles, fills: ibFills, corrections: ibCorrections, holds: ibHolds, refs: ibRefs, logs: ibLogs },
  }
}

export { makePriceSplitFake, type IbAnswerHooks } from './price-split-fakes'

type _day = Expect<IsNever<ArityMismatches<ReturnType<typeof makeRepos>['repos'], DayRepoSurface>>>
