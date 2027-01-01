// Compile-time pins of the repository surfaces. Nothing here runs: `bun run typecheck` (`tsc -b`) is what checks them.
import type { getRepos } from '../src/db/repos'
import type { RepoSurface } from '../src/domain/mr/booking'
import type { DayRepoSurface } from '../src/domain/repo-types'
import type { SplitPauseRepos } from '../src/domain/split-pause-types'
import type { SplitAnswerRepos } from '../src/domain/run-split-view'
import type { IbReadDeps } from '../src/domain/ib/runs'
import type { markCancelledLocked } from '../src/domain/ib/cancel-day'
import type { IbWaitingSendDeps } from '../src/wire/ib-waiting-send'
import type { DashboardRepos } from '../src/domain/dashboard'
import type { IbLoadRepos } from '../src/domain/ib/load'
import type { HttpDeps, HttpRepoSurface } from '../src/http/app'
import type { CaptureRepos } from '../src/wire/capture'
import type { Expect, IsNever, ArityMismatches } from './type-assert'
import type { fakeRepos } from './booking-fakes'
import type { makeFakes } from './http-fakes'
import type { getVrRepos } from '../src/db/repos-vr'
import type { NewVrCycle, SharedRunRepo, VrRepos } from '../src/domain/vr/repo-types'
import type { makeVrFakes } from './vr-fakes'
import type { getIbRepos } from '../src/db/repos-ib'
import type { IbRepos, NewIbCycle } from '../src/domain/ib/repo-types'
import type { makeIbFakes } from './ib-fakes'
import type { CaptureChoiceRepo } from '../src/domain/capture-choice'
import type { getCaptureChoiceRepos } from '../src/db/repos-capture-choice'
import type { makeChoiceFakes } from './capture-choice-fakes'

export function _dbPins(g: typeof getRepos) {
  // @ts-expect-error the real repositories need a Drizzle database
  g({})
}

export async function _orderPendingPins(r: RepoSurface) {
  // @ts-expect-error an order needs every column
  await r.orderRepo.insertMany([{ runId: 1 }])
  // @ts-expect-error 'closed' is a run status, not an order status
  await r.orderRepo.setStatus(1, 'closed')
  // @ts-expect-error limitPrice is bigint myriadths
  const _lp: string = (await r.orderRepo.get(1))!.limitPrice
  // @ts-expect-error markReported takes a list of order ids
  await r.orderRepo.markReported(1)
  // @ts-expect-error reportedAt is a timestamp string or null
  const _ra: number = (await r.orderRepo.get(1))!.reportedAt
  // @ts-expect-error a pending row needs its run, side, ticker, shares and price
  await r.pendingRepo.insert({ runId: 1 })
  // @ts-expect-error price is bigint myriadths
  const _pp: string = (await r.pendingRepo.listPending())[0]!.price
}

export async function _runPins(r: HttpRepoSurface) {
  // @ts-expect-error 'done' is not a run status
  await r.runRepo.updateStatus(1, 'done')
  // @ts-expect-error a run needs its name, pool and cost
  await r.runRepo.create({ ticker: 'X' })
  // @ts-expect-error get may return null
  const _t: string = (await r.runRepo.get(1)).ticker
  // @ts-expect-error getMany takes a list of run ids
  await r.runRepo.getMany(1)
}

export async function _restPins(r: HttpRepoSurface, d: HttpDeps) {
  // @ts-expect-error a fill needs every column
  await r.fillRepo.insert({ runId: 1 })
  // @ts-expect-error a capture needs its hash and status
  await r.captureRepo.insert({ runId: 1 })
  // @ts-expect-error a ledger entry needs kind and amount
  await r.ledgerRepo.insert({ runId: 1 })
  // @ts-expect-error a notification needs its chat
  await r.notificationRepo.insert({ text: 'x' })
  // @ts-expect-error text is a string
  const _n: number = (await r.notificationRepo.listForRun(1))[0]!.text
  // @ts-expect-error the page cursor is a row id or null
  await r.notificationRepo.listBefore('5', 20)
  // @ts-expect-error bars carry a bigint close
  const _c: string = (await d.fetchDailyBars('X', '2026-01-01', '2026-01-02'))[0]!.close
}

export async function _vrPins(r: HttpRepoSurface) {
  // @ts-expect-error getMany takes a list of run ids
  await r.sharedRunRepo.getMany(1)
  // @ts-expect-error 'done' is not a run status
  await r.vrRunRepo.updateStatus(1, 'done')
  // @ts-expect-error 'turbo' is not a VR formula
  await r.vrRunRepo.updateSettings(1, { g: 10, formula: 'turbo', bandPpm: 1, spendLimitPpm: 1, cycleDepositCents: 0 })
  // @ts-expect-error a cycle's previous close is bigint myriadths
  await r.vrCycleRepo.open({ ...({} as NewVrCycle), prevClose: '1' }, null)
  // @ts-expect-error a fill price is bigint myriadths
  await r.vrFillRepo.update(1, 2, { side: 'buy', shares: 1, price: 1, fee: 0, filledOn: '2026-01-01' })
  // @ts-expect-error cash amounts are integer cents
  await r.vrCashRepo.update(1, 2, { amountCents: '5', movedOn: '2026-01-01', note: null })
}

export async function _ibPins(r: HttpRepoSurface) {
  // @ts-expect-error 'done' is not a run status
  await r.ibRunRepo.updateStatus(1, 'done', null)
  // @ts-expect-error the only hold reason on a run is a suspected split
  await r.ibRunRepo.updateStatus(1, 'paused', 'owner')
  // @ts-expect-error the fee rate is a required second argument
  await r.ibRunRepo.updateSettings(1, {} as Parameters<typeof r.ibRunRepo.updateSettings>[1])
  // @ts-expect-error a cycle's pool is integer cents
  await r.ibCycleRepo.open({ ...({} as NewIbCycle), poolCents: '1' })
  // @ts-expect-error a fill price is bigint myriadths
  await r.ibFillRepo.update(1, 2, { side: 'buy', shares: 1, price: 1, fee: 0, filledOn: '2026-01-01', orderKind: null })
  // @ts-expect-error 'reverse' is not a correction kind
  await r.ibCorrectionRepo.insert({ runId: 1, kind: 'reverse', effectiveOn: '2026-01-01', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null })
  // @ts-expect-error 'later' is not a hold reason
  await r.ibHoldRepo.insert({ runId: 1, fromDate: '2026-01-01', toDate: null, reason: 'later' })
  // @ts-expect-error a reference price is bigint myriadths
  await r.ibRefPriceRepo.insertIfAbsent({ ticker: 'X', tradeDate: '2026-01-01', price: 1, source: 'premarket' })
  // @ts-expect-error a day's plan is fixed together with its log row
  await r.ibDayPlanRepo.fix([])
  // @ts-expect-error a part is written once: there is no update
  await r.ibDayPlanRepo.update(1)
  // @ts-expect-error 'owner' is not a cancel cause
  await r.ibDayCancelRepo.put(1, '2026-01-01', { cause: 'owner' })
  // @ts-expect-error a split's mark names the split's day
  await r.ibDayCancelRepo.put(1, '2026-01-01', { cause: 'split' })
  // @ts-expect-error 'evening' is not a day log kind
  await r.ibDayLogRepo.latestForDate(1, '2026-01-01', ['evening'])
  // @ts-expect-error listFrom needs the day it starts from
  await r.ibDayPlanRepo.listFrom(1)
  const fill = { runId: 1, side: 'buy' as const, shares: 1, price: 1n, fee: 0, filledOn: '2026-01-01', orderKind: null }
  // @ts-expect-error a new fill names its order price, null when it is not known
  await r.ibFillRepo.insert({ ...fill, source: 'manual' })
  // @ts-expect-error an order price is bigint myriadths
  await r.ibFillRepo.insert({ ...fill, source: 'assumed', orderPrice: 1 })
  // @ts-expect-error 'guessed' is not a fill source
  await r.ibFillRepo.insert({ ...fill, source: 'guessed', orderPrice: null })
  // @ts-expect-error an edit never changes a fill's source
  await r.ibFillRepo.update(1, 2, { side: 'buy', shares: 1, price: 1n, fee: 0, filledOn: '2026-01-01', orderKind: null, source: 'assumed' })
  // @ts-expect-error 'late' is not a way a day is settled
  await r.ibSettledDayRepo.mark(1, '2026-01-01', 'late')
  // @ts-expect-error settle takes the days before the fills
  await r.ibSettledDayRepo.settle(1, { cycleId: 1, how: 'assumed', endedCycle: false }, [{ ...fill, source: 'assumed', orderPrice: null }], [])
  const _res: { settleId: number | null; fillIds: number[] } = await r.ibSettledDayRepo.settle(1, { cycleId: 1, how: 'assumed', endedCycle: false }, [], [])
  // @ts-expect-error settle answers the record's id and the new fill ids, not a list of strings
  const _ids: string[] = await r.ibSettledDayRepo.settle(1, { cycleId: 1, how: 'assumed', endedCycle: false }, [], [])
  // @ts-expect-error assumeFrom is a date or null
  const _af: number = (await r.ibRunRepo.get(1))!.assumeFrom
}

export async function _ibPendingPins(r: HttpRepoSurface) {
  // @ts-expect-error a waiting IB fill price is bigint myriadths
  await r.ibPendingRepo.update(1, 2, { side: 'buy', shares: 1, price: 1, fee: null, filledOn: '2026-01-01' })
  // @ts-expect-error 'held' is not a waiting fill status
  await r.ibPendingRepo.listForRun(1, 'held')
  // @ts-expect-error writeDay takes the day's deletes, bookings and clears
  await r.ibPendingRepo.writeDay(1, { deleteIds: [] })
}

export async function _capturePins(r: HttpRepoSurface) {
  // @ts-expect-error a pending fill price is bigint myriadths
  await r.vrPendingRepo.update(1, 2, { side: 'buy', shares: 1, price: 1, fee: null, filledOn: '2026-01-01' })
  // @ts-expect-error 'hold' is not a choice answer
  await r.captureChoiceRepo.answer(1, 'hold')
}

export async function _splitPins(r: HttpRepoSurface, d: DayRepoSurface) {
  const split = { ticker: 'X', effectiveOn: '2026-01-01', numerator: 2, denominator: 1 }
  // @ts-expect-error a split ratio is two whole numbers
  await r.priceSplitRepo.recordOwner({ ...split, numerator: '2' })
  // @ts-expect-error the single-row write of a split is a test helper (`recordSplit`), not on the repository
  await r.priceSplitRepo.record(split, [])
  // @ts-expect-error the day's repository has no single-row write of a split either
  await d.priceSplitRepo.record(split, [])
  // @ts-expect-error 'manual' is not a split source
  const _s: 'manual' = (await d.priceSplitRepo.listForTicker('X'))[0]!.source
  // @ts-expect-error the seeding writer of closes is a test helper (`seedPriceHistory`), not on the repository
  await r.priceHistoryRepo.upsertMany([])
  // @ts-expect-error a ticker without stored prices has no oldest date
  const _h: string = await r.priceHistoryRepo.oldestDate('X')
  // @ts-expect-error a ticker without stored prices has no oldest date
  const _m: string = await d.priceHistoryRepo.oldestDate('X')
}

export async function _splitReadPins(c: CaptureRepos, b: DashboardRepos, l: IbLoadRepos) {
  const split = { ticker: 'X', effectiveOn: '2026-01-01', numerator: 2, denominator: 1 }
  // @ts-expect-error /status only lists a ticker's splits
  await c.priceSplitRepo.recordOwner(split)
  // @ts-expect-error the dashboard only lists a ticker's splits
  await b.priceSplitRepo.recordOwner(split)
  // @ts-expect-error loading an IB run's parts only lists its ticker's splits
  await l.priceSplitRepo.removeOwner('X', '2026-01-01')
  // @ts-expect-error a listed split carries its ratio as two numbers
  const _n: string = (await l.priceSplitRepo.listForTicker('X'))[0]!.numerator
  // @ts-expect-error a stored close comes with the day's high, null when none is stored
  const _h: bigint = (await l.priceHistoryRepo.listForTicker('X'))[0]!.high
  // @ts-expect-error /status reads the stored closes with an IB run's parts and writes none
  await c.priceHistoryRepo.upsertMany([])
}

export const _hasSplits = (r: ReturnType<typeof getRepos>): Pick<HttpRepoSurface, 'priceSplitRepo' | 'priceHistoryRepo'> & Pick<DayRepoSurface, 'priceSplitRepo' | 'priceHistoryRepo'> => r
export const _readsSplits = (r: ReturnType<typeof getRepos>): Pick<CaptureRepos, 'priceSplitRepo'> & Pick<DashboardRepos, 'priceSplitRepo'> & Pick<IbLoadRepos, 'priceSplitRepo'> => r
export const _loadsIbParts = (r: ReturnType<typeof getRepos>): IbLoadRepos & DashboardRepos & Pick<CaptureRepos, 'priceHistoryRepo'> => r
export const _hasNew = (r: ReturnType<typeof getRepos>): Pick<HttpRepoSurface, 'vrPendingRepo' | 'captureChoiceRepo'> => r
export const _realHasIbPending = (r: ReturnType<typeof getRepos>): Pick<IbRepos, 'ibPendingRepo'> => r
export const _fakeHasIbPending = (r: ReturnType<typeof makeIbFakes>['repos']): Pick<IbRepos, 'ibPendingRepo'> => r
export const _fakeHasNew = (r: ReturnType<typeof makeVrFakes>['repos']): Pick<VrRepos, 'vrPendingRepo'> => r
export type _realChoice = Expect<IsNever<ArityMismatches<ReturnType<typeof getCaptureChoiceRepos>, { captureChoiceRepo: CaptureChoiceRepo }>>>
export type _choiceFake = Expect<IsNever<ArityMismatches<{ captureChoiceRepo: ReturnType<typeof makeChoiceFakes>['captureChoiceRepo'] }, { captureChoiceRepo: CaptureChoiceRepo }>>>

export type _real = Expect<IsNever<ArityMismatches<ReturnType<typeof getRepos>, HttpRepoSurface>>>
export type _realCapture = Expect<IsNever<ArityMismatches<ReturnType<typeof getRepos>, CaptureRepos>>>
export type _realDay = Expect<IsNever<ArityMismatches<ReturnType<typeof getRepos>, DayRepoSurface>>>
export type _booking = Expect<IsNever<ArityMismatches<ReturnType<typeof fakeRepos>['repos'], RepoSurface>>>
export type _http = Expect<IsNever<ArityMismatches<ReturnType<typeof makeFakes>['repos'], HttpRepoSurface>>>
export type _realVr = Expect<IsNever<ArityMismatches<ReturnType<typeof getVrRepos>, VrRepos & { sharedRunRepo: SharedRunRepo }>>>
export type _vrFake = Expect<IsNever<ArityMismatches<ReturnType<typeof makeVrFakes>['repos'], VrRepos & { sharedRunRepo: SharedRunRepo }>>>
export type _realIb = Expect<IsNever<ArityMismatches<ReturnType<typeof getIbRepos>, IbRepos>>>
export type _ibFake = Expect<IsNever<ArityMismatches<ReturnType<typeof makeIbFakes>['repos'], IbRepos>>>
export const _httpPauses = (r: HttpRepoSurface): SplitPauseRepos => r
export const _dayPauses = (r: DayRepoSurface): SplitPauseRepos => r
export const _pauseServes = (r: SplitPauseRepos): [SplitAnswerRepos, IbReadDeps['repos'], Parameters<typeof markCancelledLocked>[0], IbWaitingSendDeps['repos']] => [r, r, r, r]
// @ts-expect-error a fake that drops listForRun's date is caught
export type _neg = Expect<IsNever<ArityMismatches<{ orderRepo: { listForRun(runId: number): Promise<[]> } }, Pick<RepoSurface, 'orderRepo'>>>>
