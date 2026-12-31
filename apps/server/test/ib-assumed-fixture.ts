import { defaultIbSettings, type IbOrder, type IbOrderKind, type IbOrderType, type IbRemark } from '@st/strategies/infinite-buying'
import { assumption } from '../src/domain/ib/assumed'
import type { IbAssumedDayView, IbEarlyView } from '../src/domain/ib/assumed-views'
import { loadIbParts, type IbParts } from '../src/domain/ib/load'
import { backfillDayPlans } from '../src/domain/ib/plan-backfill'
import { orderDto } from '../src/domain/ib/order-wire'
import type { IbCycleRow, IbSettledHow, NewIbPending } from '../src/domain/ib/repo-types'
import type { IbAssumedSplitView, IbSplitMismatchView } from '../src/domain/ib/split-views'
import type { ReadDraft } from '../src/domain/vision-records-types'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { makeFakes } from './http-fakes'
import { insertLogRow } from './ib-plan-fixture'

type Fakes = ReturnType<typeof makeFakes>

export const A_TICKER = 'TQQQ'
export const A_START = '2026-12-01'
/** The day most cases assume: a Monday, with 12-08 the next order day. */
export const A_DAY = '2026-12-07'
export const A_NEXT = '2026-12-08'
/** 0.07%: a fee that is not zero and not a round number. */
export const A_COST_PPM = 700

/** What `planView` requires of a caller that has no assumed splits or days to show, expects no split from the calendar, has no split block and no ratio mismatch. */
export const NO_ASSUMED: {
  assumedSplits: IbAssumedSplitView[]; assumedDays: IbAssumedDayView[]; notCountedYet: null; early: IbEarlyView[]; expectedSplit: null
  splitBlock: null; splitMismatches: IbSplitMismatchView[]
} = { assumedSplits: [], assumedDays: [], notCountedYet: null, early: [], expectedSplit: null, splitBlock: null, splitMismatches: [] }

export const order = (side: 'buy' | 'sell', type: IbOrderType, kind: IbOrderKind, price: bigint | null, shares: number, remarks: IbRemark[] = []): IbOrder =>
  ({ side, type, kind, price, shares, remarks })

/** A second-half day as the engine would send it for a holding of 100 shares. */
export const DAY_ORDERS: IbOrder[] = [
  order('buy', 'loc', 'main', 314_000n, 12),
  order('buy', 'loc', 'average', 305_500n, 12),
  order('sell', 'loc', 'quarter', 331_000n, 25),
  order('sell', 'limit', 'take-profit', 362_000n, 75),
]

/** What a test adds to an IB run of `f`: sent orders, closes, booked fills, marks; and the parts as a reader of `orderDay` loads them. */
export function assumedKit(f: Fakes, runId: number, ticker = A_TICKER) {
  /**
   * `orders`: the engine's orders, or the raw text of the row for one that cannot be read. The first call for a day writes the sent day with its
   * parts; a later one only a `resend` row, as "Resend" does (`insertLogRow`). `sentAt`: epoch seconds, 04:30 New York of the day when absent.
   */
  const sent = (day: string, orders: readonly IbOrder[] | string, o: { cycleSeq?: number | null; sentAt?: number } = {}): Promise<number> =>
    insertLogRow(f.repos, {
      runId, tradeDate: day, kind: 'resend', engineVersion: 3, explainJson: '[]', at: o.sentAt ?? nyInstant(day, '04:30'),
      stateJson: JSON.stringify(o.cycleSeq === null ? {} : { cycleSeq: o.cycleSeq ?? 1 }),
      ordersJson: typeof orders === 'string' ? orders : JSON.stringify(orders.map(orderDto)),
    })
  /**
   * Derives the day's parts anew from its sent rows, as the start-up backfill does for a day sent before the parts were stored: the orders of
   * the newest row, the limit part fixed at `takeProfitSince`. For a day with several sent rows; the running app never changes a stored part.
   */
  const backfilled = async (day: string): Promise<void> => {
    for (let i = f.ib.plans.length - 1; i >= 0; i--) if (f.ib.plans[i]!.runId === runId && f.ib.plans[i]!.tradeDate === day) f.ib.plans.splice(i, 1)
    await backfillDayPlans(f.repos, (message) => { throw new Error(message) })
  }
  const close = (day: string, price: bigint, high: bigint | null = null) => f.repos.priceHistoryRepo.upsertClose({ ticker, tradeDate: day, close: price, high })
  const fill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string, orderKind: IbOrderKind | null = null, fee = 0) =>
    f.repos.ibFillRepo.insert({ runId, side, shares, price, fee, filledOn, source: 'manual', orderKind, orderPrice: null })
  const mark = (day: string, how: IbSettledHow = 'manual') => f.repos.ibSettledDayRepo.mark(runId, day, how)
  const partsAt = async (orderDay: string): Promise<IbParts> => loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, orderDay)
  let nextPosition = 0
  /** A waiting screenshot row (a 12-share buy on `A_DAY` of capture 7 unless `over` says otherwise) and its read, with the screenshot of its capture stored unless `image` is false: the row id. */
  const pending = async (over: Partial<NewIbPending> = {}, image = true): Promise<number> => {
    const row: NewIbPending = { runId, captureId: 7, side: 'buy', shares: 12, price: 310_200n, fee: null, filledOn: A_DAY, dateRead: true, dupPrice: null, orderPrice: null, ...over }
    // The read of the row, as the intake writes it: what the screenshot said, before the owner changes anything.
    const read: ReadDraft = {
      visionCallId: 1, captureId: row.captureId, position: nextPosition++, side: row.side, ticker, shares: row.shares, price: row.price, fee: row.fee, filledOn: row.dateRead ? row.filledOn : null,
      orderType: null, orderPrice: row.orderPrice, orderPriceRead: row.orderPrice !== null, orderedShares: null, orderTime: null, disposition: 'row', correctionId: null, cites: null, setAsideUntil: null,
    }
    const [id] = await f.repos.ibPendingRepo.insertMany([row], { ofRows: [read], others: [] })
    if (image) await f.repos.captureImageRepo.insertIgnore({ captureId: row.captureId!, mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 })
    return id!
  }
  return { sent, backfilled, close, fill, mark, partsAt, pending }
}

/** A TQQQ run from 2026-12-01 with cycle 1, a $10,000 pool and a fee rate of 0.07%, created in `f`: its id. */
export const assumedRun = (f: Fakes, ticker = A_TICKER): Promise<number> =>
  f.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 1_000_000), splits: 20, ticker, name: 'Tq', costPpm: A_COST_PPM, startDate: A_START })

export async function assumedSetup(ticker = A_TICKER) {
  const f = makeFakes()
  const runId = await assumedRun(f, ticker)
  return { f, runId, ...assumedKit(f, runId, ticker) }
}

export const latestCycle = (p: IbParts): IbCycleRow => p.cycles.at(-1)!

/** The assumption of the latest cycle, as every reader computes it. */
export const assumedOf = (p: IbParts) => assumption(p, latestCycle(p))
