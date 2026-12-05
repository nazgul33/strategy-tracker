import type { ISODate, RunState } from '@st/core'
import type {
  DayRepoSurface, NewNotification, NewOrder, NewPriceSplit, NewRun, NotificationRow, OrderRecord, OrderStatus, PriceSplitRepo, PriceSplitRow, RunRow, RunStatus,
} from '../src/domain/repo-types'
import type { IbClosing, IbOwnerAnswer, IbRefPriceRow, NewIbCorrection } from '../src/domain/ib/repo-types'
import { fakeCorrectionRepo } from './fake-corrections'
import { fakeRunRow, rehydrate, serializeState, FAKE_CREATED_AT } from './booking-fakes'
import { makeChoiceFakes } from './capture-choice-fakes'
import { makeVrFakes } from './vr-fakes'
import { makeIbFakes } from './ib-fakes'
import { normTicker, type BarRow } from '../src/db/repos-bars'
import type { Expect, IsNever, ArityMismatches } from './type-assert'

/** What the owner answers of `priceSplitRepo` write into the IB fake's corrections, which is the other half of their one transaction. */
export interface IbAnswerHooks {
  insert(entry: NewIbCorrection): number
  deleteById(runId: number, id: number): void
  move(ids: readonly number[], day: ISODate): void
  /** A restore function for the corrections as they are now (the fake's rollback). */
  snapshot(): () => void
}

/**
 * In-memory priceSplitRepo over the stores it is handed: `record` writes the stored prices and the IB reference prices, as the real one does.
 * With `candles` (the price bar fake), it also adjusts the stored candles before a provider's split, for the outcomes `recorded` and `replaced-owner`.
 * With `ibAnswers` (the IB fake's), `recordOwner` with an answer and `mergeOwner` also write the run's corrections, all or nothing.
 */
export function makePriceSplitFake(
  priceHistory: { ticker: string; tradeDate: string; close: bigint }[], refs: IbRefPriceRow[],
  candles?: { adjustBefore(split: { ticker: string; effectiveOn: string; numerator: number; denominator: number }): void },
  ibClosing?: (runId: number, closing: IbClosing) => void,
  ibAnswers?: IbAnswerHooks,
) {
  const answerHooks = (): IbAnswerHooks => {
    if (ibAnswers === undefined) throw new Error('this price split fake was built without IB answer hooks (the fifth argument of makePriceSplitFake)')
    return ibAnswers
  }
  const closer = (): ((runId: number, closing: IbClosing) => void) => {
    if (ibClosing === undefined) throw new Error('this price split fake was built without a closing writer (the fourth argument of makePriceSplitFake)')
    return ibClosing
  }
  const priceSplits: PriceSplitRow[] = []
  const find = (ticker: string, effectiveOn: string) => priceSplits.find((r) => r.ticker === normTicker(ticker) && r.effectiveOn === effectiveOn)
  const stored = (split: NewPriceSplit, source: PriceSplitRow['source']): PriceSplitRow => ({
    ticker: normTicker(split.ticker), effectiveOn: split.effectiveOn, numerator: split.numerator, denominator: split.denominator, source, recordedAt: FAKE_CREATED_AT,
  })
  const priceSplitRepo = {
    async listForTicker(ticker: string) {
      return priceSplits.filter((r) => r.ticker === normTicker(ticker)).sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : 1)).map((r) => ({ ...r }))
    },
    async record(split: NewPriceSplit, bars: BarRow[], lastCloseRef: { tradeDate: string; price: bigint } | null) {
      const existing = find(split.ticker, split.effectiveOn)
      if (existing?.source === 'provider') return 'exists'
      if (existing) Object.assign(existing, { numerator: split.numerator, denominator: split.denominator, source: 'provider' })
      else priceSplits.push(stored(split, 'provider'))
      candles?.adjustBefore({ ...split, ticker: normTicker(split.ticker) })
      for (const b of bars) {
        const row = { ...b, ticker: normTicker(b.ticker) }
        const hit = priceHistory.find((x) => x.ticker === row.ticker && x.tradeDate === row.tradeDate)
        if (hit) Object.assign(hit, row)
        else priceHistory.push(row)
      }
      if (lastCloseRef) {
        const ref = refs.find((x) => x.ticker === normTicker(split.ticker) && x.tradeDate === lastCloseRef.tradeDate && x.source === 'last-close')
        if (ref) ref.price = lastCloseRef.price
      }
      return existing ? 'replaced-owner' : 'recorded'
    },
    async recordOwner(split: NewPriceSplit, answer?: IbOwnerAnswer) {
      if (find(split.ticker, split.effectiveOn)) return { recorded: false, correctionId: null }
      const hooks = answer === undefined ? null : answerHooks()
      if (answer?.closing !== undefined) closer()
      const row = stored(split, 'owner')
      priceSplits.push(row)
      if (answer === undefined || hooks === null) return { recorded: true, correctionId: null }
      // One transaction: when a step throws, the owner's row and the corrections are back as they were.
      const restore = hooks.snapshot()
      try {
        if (answer.replaceId !== null) hooks.deleteById(answer.entry.runId, answer.replaceId)
        const correctionId = hooks.insert(answer.entry)
        if (answer.closing !== undefined) closer()(answer.entry.runId, answer.closing)
        return { recorded: true, correctionId }
      } catch (e) {
        priceSplits.splice(priceSplits.indexOf(row), 1)
        restore()
        throw e
      }
    },
    async mergeOwner(ticker: string, ownerOn: string, providerOn: string, moves: readonly number[], close?: { runId: number; closing: IbClosing }) {
      const row = find(ticker, ownerOn)
      if (row?.source !== 'owner') return false
      const hooks = answerHooks()
      if (close !== undefined) closer()
      const restore = hooks.snapshot()
      const at = priceSplits.indexOf(row)
      priceSplits.splice(at, 1)
      try {
        hooks.move(moves, providerOn)
        if (close !== undefined) closer()(close.runId, close.closing)
        return true
      } catch (e) {
        priceSplits.splice(at, 0, row)
        restore()
        throw e
      }
    },
    async keepApart(ticker: string, ownerOn: string) {
      const row = find(ticker, ownerOn)
      if (row?.source !== 'owner') return false
      row.keptApart = true
      return true
    },
    async removeOwner(ticker: string, effectiveOn: string, close?: { runId: number; closing: IbClosing }) {
      const row = find(ticker, effectiveOn)
      if (row?.source !== 'owner') return false
      const closeIn = close === undefined ? null : closer()
      const at = priceSplits.indexOf(row)
      priceSplits.splice(at, 1)
      if (close !== undefined && closeIn !== null) {
        // One transaction: when the closing cannot be written the row is back, as a rollback leaves it.
        try {
          closeIn(close.runId, close.closing)
        } catch (e) {
          priceSplits.splice(at, 0, row)
          throw e
        }
      }
      return true
    },
  } satisfies PriceSplitRepo
  return { priceSplits, priceSplitRepo }
}

export function makeRepos() {
  const runs: RunRow[] = []
  const orders: OrderRecord[] = []
  const notifications: NotificationRow[] = []
  let orderSeq = 1
  const runRepo = {
    async list() { return runs },
    async get(id: number) { return runs.find((r) => r.id === id) ?? null },
    async create(input: NewRun) { const id = runs.length + 1; runs.push(fakeRunRow(id, input)); return id },
    async updateStatus(id: number, s: RunStatus) { const r = runs.find((x) => x.id === id); if (r) r.status = s },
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
    async listForRun(runId: number, d?: string) { return orders.filter((o) => o.runId === runId && (d === undefined || o.tradeDate === d)) },
    async listForRunFrom(runId: number, fromDate: string) { return orders.filter((o) => o.runId === runId && o.tradeDate >= fromDate).sort((a, b) => a.id - b.id) },
    async get(id: number) { return orders.find((x) => x.id === id) ?? null },
    async markStale(d: string) { let c = 0; for (const o of orders) if (o.status === 'open' && o.tradeDate < d) { o.status = 'stale'; c++ } return c },
    async setStatus(id: number, s: OrderStatus, _cancelReason?: string) { const o = orders.find((x) => x.id === id); if (o) o.status = s },
    async listUnreportedStale(runId: number) { return orders.filter((o) => o.runId === runId && o.status === 'stale' && o.reportedAt === null).sort((a, b) => a.id - b.id) },
    async markReported(ids: number[]) { for (const o of orders) if (ids.includes(o.id)) o.reportedAt = FAKE_CREATED_AT },
  }
  const notificationRepo = {
    async insert(n: NewNotification) { notifications.push({ id: notifications.length + 1, sentAt: FAKE_CREATED_AT, ...n }) },
  }
  const ibFakes = makeIbFakes({ otherRuns: () => [...runs, ...vrFakes.runs] })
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
  }
  const { priceSplits, priceSplitRepo } = makePriceSplitFake(priceHistory, ibFakes.refs, undefined, ibFakes.closeIn, ibFakes.answers)
  const repos = {
    ...vrFakes.repos, ...ibFakes.repos, priceHistoryRepo, priceSplitRepo, captureChoiceRepo: choiceFakes.captureChoiceRepo, runRepo, bucketRepo, orderRepo, notificationRepo, correctionRepo: fakeCorrectionRepo().repo,
    fillRepo: { insert: async (_fill) => {}, async listForRun(_runId) { return [] } },
    pendingRepo: { insert: async (_p) => 1, listPending: async () => [], hasLiveForCapture: async (_captureId) => false, hasConfirmedForCapture: async (_captureId) => false, decide: async (_id, _status, _edited) => false },
    captureRepo: { findByHash: async (_runId, _hash) => null, setStatus: async (_id, _status) => {}, insert: async (_c) => ({ inserted: true, id: 1 }) },
    captureImageRepo: { insertIgnore: async (_row) => true, getBytes: async (_captureId) => null, isKept: async (_captureId) => false, setKeep: async (_captureId) => {}, deleteFor: async (_captureId) => {}, discard: async (_captureId) => false, listKept: async (_limit) => [] },
    visionReviewRepo: { insertIgnore: async (_row) => {}, listForCaptures: async (_captureIds) => [], deleteFor: async (_captureId) => {} },
    ledgerRepo: { insert: async (_l) => {}, listForRun: async (_runId) => [] },
  } satisfies DayRepoSurface
  const { runs: vrRuns, cycles: vrCycles, fills: vrFills, cash: vrCash, pending: vrPending } = vrFakes
  const { runs: ibRuns, cycles: ibCycles, fills: ibFills, corrections: ibCorrections, holds: ibHolds, refs: ibRefs, logs: ibLogs } = ibFakes
  return {
    repos, runs, orders, notifications, priceHistory, priceSplits,
    vr: { runs: vrRuns, cycles: vrCycles, fills: vrFills, cash: vrCash, pending: vrPending },
    ib: { runs: ibRuns, cycles: ibCycles, fills: ibFills, corrections: ibCorrections, holds: ibHolds, refs: ibRefs, logs: ibLogs },
  }
}

type _day = Expect<IsNever<ArityMismatches<ReturnType<typeof makeRepos>['repos'], DayRepoSurface>>>
