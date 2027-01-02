import { applyBuyFill, type RunState } from '@st/core'
import type { HttpDeps, HttpRepoSurface } from '../src/http/app'
import type { InTransaction } from '../src/domain/repo-types'
import { MrNameTakenError, type DayRepoSurface, type NewLedgerEntry, type NewOrder, type RunRow, type RunStatus } from '../src/domain/repo-types'
import type { PoolBucketRepo } from '../src/domain/mr/pool-edit'
import { fakeCorrectionRepo } from './mr-fake-corrections'
import { fakeSimRepo } from './mr-fake-sim'
import { fakeRunRow, snapshotTables, type FakeTable } from './booking-fakes'
import { makeVrFakes } from './vr-fakes'
import { makeIbFakes } from './ib-fakes'
import { makeVisionFakes } from './vision-fakes'
import { makeChoiceFakes } from './capture-choice-fakes'
import { makePriceSplitFake } from './price-split-fakes'
import { normTicker } from '../src/db/repos-bars'
import { makePriceBarFakes } from './price-bar-fakes'
import { candle } from './price-bar-fixture'
import type { BarSize } from '@st/market-data/intraday'
import type { CollectOutcome, CollectRange } from '../src/market/price-bars'
import { makeSplitCalendarFake } from './split-calendar-fakes'
import { makeRunSplitFake, runWriteOver } from './run-split-fakes'
import { fakeRunHooks, makeSplitEventFake } from './split-pause-fakes'
import { makeIbSimFake } from './ib-sim-fakes'
import { makeLiveSettings } from '../src/wire/live-settings'
import { makeBookFakes } from './http-fakes-books'
import { makeVisionRecordsFake } from './vision-records-fakes'
import { makeVisionSummaryFake } from './vision-summary-fakes'
import type { FakeImage } from './vision-fakes'
import { makePriceFakes } from './http-fakes-prices'
import { PASSWORD, SECRET } from './http-fakes-requests'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'
import { noHooks } from './no-hooks'

export { PASSWORD, SECRET, json, loginAs, createRun, postFill } from './http-fakes-requests'

export function makeFakes() {
  let runIdSeq = 1
  const runs: RunRow[] = []
  const records = makeVisionRecordsFake()
  const correctionFake = fakeCorrectionRepo(records)
  const states = new Map<number, RunState>()
  const captureImages: FakeImage[] = []
  const { poolEdits, fills, ledger, orders, pending, notifications, settings, orderRepo, fillRepo, pendingRepo, captureRepo, ledgerRepo, notificationRepo, settingsRepo, poolEditRepo } = makeBookFakes(records, captureImages)
  const bucketRepo = {
    async loadState(runId: number) { return states.get(runId)! },
    async saveState(runId: number, state: RunState) { states.set(runId, state) },
    // calls through the repo objects: tests replace their methods
    async saveStateWithOrders(runId: number, state: RunState, os: NewOrder[]) {
      await orderRepo.insertMany(os)
      await bucketRepo.saveState(runId, state)
    },
    async saveStateWithPool(runId: number, state: RunState, poolCents: number, ledgerEntry: NewLedgerEntry) {
      await poolEditRepo.insert({ runId, poolCents })
      await ledgerRepo.insert(ledgerEntry)
      await bucketRepo.saveState(runId, state)
      await runRepo.updatePool(runId, poolCents)
    },
  } satisfies DayRepoSurface['bucketRepo'] & PoolBucketRepo
  const runRepo = {
    async list() { return [...runs] },
    async get(id: number) { return runs.find((r) => r.id === id) ?? null },
    async getMany(ids: number[]) { return runs.filter((r) => ids.includes(r.id)) },
    async create(input) {
      if ([...runs, ...vrFakes.runs, ...ibFakes.runs].some((r) => r.name === input.name)) throw new MrNameTakenError(input.name)
      const id = runIdSeq++
      if (input.initialRunState) states.set(id, input.initialRunState)
      runs.push(fakeRunRow(id, input))
      return id
    },
    async updateStatus(id, status) { const r = runs.find((x) => x.id === id); if (r) { r.status = status; r.pauseCause = null } },
    async updateStatusMany(ids: number[], from: RunStatus[], to: RunStatus) {
      let n = 0
      for (const r of runs) if (ids.includes(r.id) && from.includes(r.status)) { r.status = to; r.pauseCause = null; n += 1 }
      return n
    },
    async updatePool(id: number, poolCents: number) {
      const r = runs.find((x) => x.id === id); if (r) r.poolCents = poolCents
    },
    async updateOrderShaping(id: number, v: { buyGapPpm: number; sellGapPpm: number; cutLossPpm: number }) {
      const r = runs.find((x) => x.id === id); if (r) { r.buyGapPpm = v.buyGapPpm; r.sellGapPpm = v.sellGapPpm; r.cutLossPpm = v.cutLossPpm }
    },
  } satisfies HttpRepoSurface['runRepo']
  const { sampleMarked, captureImageRepo, visionSampleRepo } = makeVisionFakes(
    captureImages, records,
    async (id) => (await pendingRepo.hasLiveForCapture(id)) || (await vrFakes.repos.vrPendingRepo.hasPendingForCapture(id)) || (await ibFakes.repos.ibPendingRepo.hasPendingForCapture(id)),
  )
  const sent: { chatId: string; text: string; extra?: Record<string, unknown> }[] = []
  const { repo: simRepo, simRuns, simDays } = fakeSimRepo()
  const ibSim = makeIbSimFake()
  const { priceHistory, priceHistoryRepo, coverage, barCoverageRepo } = makePriceFakes()
  const cal = makeSplitCalendarFake()
  const ibFakes = makeIbFakes({ otherRuns: () => [...runs, ...vrFakes.runs], images: captureImages, calendar: cal, records, splitEvents: () => splitEvents })
  const vrFakes = makeVrFakes({ otherRuns: () => [...runs, ...ibFakes.runs], images: captureImages, records })
  const splitEvents = makeSplitEventFake({ ...fakeRunHooks(() => [...runs, ...vrFakes.runs, ...ibFakes.runs]), orderRepo, ibHolds: ibFakes.holds })
  const runSplits = makeRunSplitFake(undefined, runWriteOver(bucketRepo, ledgerRepo, ledger), splitEvents)
  const choiceFakes = makeChoiceFakes()
  const bars = makePriceBarFakes()
  const { priceBarRepo } = bars
  const { priceSplits, priceSplitRepo, priceSplitPendingRepo, pendingSplits } = makePriceSplitFake(priceHistory, undefined, ibFakes.closeIn, ibFakes.answers)
  const repos = {
    brokerEvidenceRepo: fakeBrokerEvidenceRepo([]),
    ...vrFakes.repos, ...ibFakes.repos, ...{ visionCallRepo: records.visionCallRepo, captureReadRepo: records.captureReadRepo, visionDecisionRepo: records.visionDecisionRepo, visionSummaryRepo: makeVisionSummaryFake(records), visionSampleRepo }, captureChoiceRepo: choiceFakes.captureChoiceRepo, runRepo, bucketRepo, orderRepo, fillRepo, pendingRepo, correctionRepo: correctionFake.repo, captureRepo, captureImageRepo, ledgerRepo, notificationRepo,
    settingsRepo, poolEditRepo, simRepo, ibSimRepo: ibSim.repo, priceHistoryRepo, barCoverageRepo, priceSplitRepo, priceSplitPendingRepo, priceBarRepo, splitCalendarRepo: cal.splitCalendarRepo, runSplitRepo: runSplits.runSplitRepo,
    splitEventRepo: splitEvents.splitEventRepo,
  } satisfies HttpRepoSurface
  // MR's tables only (VR and IB write a day through their repositories): a copy before `fn`, put back in place when `fn` throws.
  // `fn` is handed the very `repos` object above, not a bound copy: a test that replaces a repository method (or spreads `repos` with overrides) is seen by
  // `fn` as it is, so the press tests keep to these repos and patch their methods in place.
  const mrTables: FakeTable[] = [
    runs, states, poolEdits, fills, ledger, orders, pending, notifications, settings, priceSplits, correctionFake.store, runSplits.answers, splitEvents.events, splitEvents.lines,
    cal.rows, records.calls, records.reads, records.decisions, records.captureRuns, captureImages, sampleMarked,
  ]
  const inTransaction: InTransaction = async (fn) => {
    const restore = snapshotTables(mrTables)
    try {
      return await fn(repos)
    } catch (e) {
      restore()
      throw e
    }
  }
  const vr = { runs: vrFakes.runs, cycles: vrFakes.cycles, fills: vrFakes.fills, cash: vrFakes.cash, pending: vrFakes.pending, dayNotices: vrFakes.dayNotices, idempotency: vrFakes.idempotency }
  const ib = { runs: ibFakes.runs, cycles: ibFakes.cycles, fills: ibFakes.fills, corrections: ibFakes.corrections, holds: ibFakes.holds, refs: ibFakes.refs, logs: ibFakes.logs, settled: ibFakes.settled, settles: ibFakes.settles, notices: ibFakes.notices, pending: ibFakes.pending, reverseChanges: ibFakes.reverseChanges, plans: ibFakes.plans, cancels: ibFakes.cancels }
  return { repos, inTransaction, splitEvents, records, vr, ib, choices: choiceFakes.choices, corrections: correctionFake.store, runs, poolEdits, fills, ledger, orders, pending, captureImages, sampleMarked, notifications, sent, settings, states, simRuns, simDays, ibSim, priceHistory, coverage, priceSplits, pendingSplits, bars, cal, runSplits }
}

export function makeDeps(fakes: ReturnType<typeof makeFakes>): HttpDeps {
  return {
    repos: fakes.repos,
    inTransaction: fakes.inTransaction,
    password: PASSWORD,
    sessionSecret: SECRET,
    today: () => '2026-11-10',
    defaultSettings: { defaultCostPpm: 700 },
    live: makeLiveSettings({ settingsRepo: fakes.repos.settingsRepo, env: { visionBaseUrl: 'http://x', visionModel: 'm', digestLang: 'en' } }),
    triggerMorning: async () => 'morning-ok',
    splitHooks: noHooks,
    fetchDailyBars: async () => [],
    allowedChatIds: ['42'],
    send: async (chatId: string, text: string, extra?: Record<string, unknown>) => { fakes.sent.push({ chatId, text, ...(extra === undefined ? {} : { extra }) }) },
    routeCapture: async () => {},
  }
}

// Buckets 0 and 9 hold 10 shares each, each with a live target and stop dated 2026-11-10 (the fake `today`): a 10-share sell at 96.50 fits both.
export async function seedTwoHeldBuckets(f: ReturnType<typeof makeFakes>, runId: number) {
  let s = f.states.get(runId)!
  for (const idx of [0, 9]) s = applyBuyFill(s, idx, 10, 1_000_000n, 0, '2026-11-01')
  f.states.set(runId, s)
  await f.repos.orderRepo.insertMany([0, 9].flatMap((bucketIdx) => (['sell_loc', 'stop_sell'] as const).map((kind) => ({
    runId, tradeDate: '2026-11-10', kind, bucketIdx, limitPrice: kind === 'sell_loc' ? 1_030_000n : 970_000n, shares: 10, status: 'open' as const,
  }))))
}

/**
 * A recording `collectBars` for the HTTP deps: `outcome` is what it answers and `effect` what it does to the candle fake meanwhile
 * (by default it stores two candles of the asked size, as a collector would after a `stored` answer).
 */
export function makeCollectFake(bars: ReturnType<typeof makeFakes>['bars']) {
  const calls: { ticker: string; size: BarSize; range: CollectRange }[] = []
  const fake = {
    calls,
    outcome: 'stored' as CollectOutcome,
    effect: async (ticker: string, size: BarSize): Promise<void> => {
      for (const i of [0, 1]) {
        const c = candle('2026-11-09', i)
        if (!bars.rows.some((r) => r.ticker === normTicker(ticker) && r.barSize === size && r.startAt === c.startAt)) bars.rows.push({ ...c, ticker: normTicker(ticker), barSize: size })
      }
    },
    collectBars: async (ticker: string, size: BarSize, range: CollectRange): Promise<CollectOutcome> => {
      calls.push({ ticker, size, range })
      await fake.effect(ticker, size)
      return fake.outcome
    },
  }
  return fake
}
