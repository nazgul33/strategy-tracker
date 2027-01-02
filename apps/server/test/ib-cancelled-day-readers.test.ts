import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { labelRows } from '../src/domain/ib/pending-labels'
import { loadDaysExpected } from '../src/domain/ib/pending-days'
import { loadIbDetail } from '../src/domain/ib/runs'
import type { IbCancelBy } from '../src/domain/ib/repo-types'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS, assumedOf } from './ib-assumed-fixture'
import { assumedHttp, fillBody, refused } from './ib-assumed-http-fixture'
import { candlesKit } from './ib-candles-fixture'
import { bookRow } from './ib-confirm-checked-fixture'
import { IB_TODAY, priceOfToday, silence } from './ib-day-fixture'
import { NEXT, pause, record, resume } from './ib-pause-fixture'
import { confirmSetup } from './ib-pending-confirm-fixture'
import { fixedDay } from './ib-plan-fixture'

const CAUSES: [string, IbCancelBy][] = [['a split', { cause: 'split', splitOn: A_DAY }], ["the owner's pause", { cause: 'pause' }]]
const NOTHING = { status: 200, body: { days: [], left: [], fillIds: [], orders: null } }
const FRI = '2026-12-04'

/** 100 shares held; Monday's orders are stored, its close and high would fill the main buy and the take-profit, and `by` cancelled the day. */
async function cancelled(by: IbCancelBy) {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 365_000n)
  await s.f.repos.ibDayCancelRepo.put(s.runId, A_DAY, by)
  return s
}

describe.each(CAUSES)('a day %s cancelled has no orders for any reader', (_, by) => {
  test('it is no assumed day, and its candles are not read', async () => {
    const s = await cancelled(by)
    const asked: string[][] = []
    const barsOn = s.f.repos.priceBarRepo.barsOn.bind(s.f.repos.priceBarRepo)
    s.f.repos.priceBarRepo.barsOn = async (ticker, days) => { asked.push([...days]); return barsOn(ticker, days) }
    const parts = await s.partsAt(A_NEXT)
    expect([parts.plans, parts.cancelled, assumedOf(parts).days]).toEqual([[], [A_DAY], []])
    expect(asked).toEqual([[A_NEXT]])
  })

  test('"Filled as assumed" through it books no fill and writes no mark', async () => {
    const s = await cancelled(by)
    const before = s.stored()
    expect(await s.settle(A_DAY)).toEqual(NOTHING)
    expect(s.stored()).toEqual(before)
  })

  test('"Filled as assumed" past it settles the days before and after, and not it', async () => {
    const s = await cancelled(by)
    for (const day of [FRI, A_NEXT]) {
      await s.sent(day, DAY_ORDERS)
      await s.close(day, 310_200n, 318_000n)
    }
    const res = await s.settle(A_NEXT)
    expect(res.status).toBe(200)
    expect(res.body.days.map((d: { date: string }) => d.date)).toEqual([FRI, A_NEXT])
    expect(s.marks().map(([d]) => d)).toEqual([FRI, A_NEXT])
    expect(s.f.ib.fills.filter((f) => f.filledOn === A_DAY)).toEqual([])
  })

  test('a settle of it by hand is refused and writes nothing', async () => {
    const s = await cancelled(by)
    const before = s.stored()
    expect(await s.settleByHand(A_DAY, [])).toEqual(refused('ib-day-not-assumed'))
    expect(await s.settleByHand(A_DAY, [{ side: 'sell', shares: 75, price: '36.2', fee: '0', orderKind: 'take-profit' }])).toEqual(refused('ib-day-not-assumed'))
    expect(s.stored()).toEqual(before)
  })

  test('a fill the owner made before he cancelled is booked with "add fill"', async () => {
    const s = await cancelled(by)
    expect((await s.addFill(fillBody('sell', 75, '36.2', A_DAY, 'take-profit'))).status).toBe(201)
    expect((await s.partsAt(A_NEXT)).fills.at(-1)).toMatchObject({ side: 'sell', shares: 75, filledOn: A_DAY })
  })

  test('the run page lists it neither as assumed nor as waiting for its close', async () => {
    const s = await cancelled(by)
    let plan = (await s.detail()).plan
    expect([plan.assumedDays, plan.closePendingDay ?? null, plan.notCountedYet]).toEqual([[], null, null])
    // Tuesday is cancelled too, and its close is not stored: the day a plan would wait for.
    await s.sent(A_NEXT, DAY_ORDERS)
    await s.f.repos.ibDayCancelRepo.put(s.runId, A_NEXT, by)
    plan = (await s.detail()).plan
    expect([plan.assumedDays, plan.closePendingDay ?? null, plan.notCountedYet]).toEqual([[], null, null])
  })

  test('no early take-profit of it is assumed, though a candle reaches the price', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_NEXT, DAY_ORDERS)
    candlesKit(s.f, s.runId, A_TICKER).candle(A_NEXT, '08:00', 'pre', 362_000n)
    expect(assumedOf(await s.partsAt(A_NEXT)).early).toMatchObject([{ date: A_NEXT, why: 'assumed' }])
    await s.f.repos.ibDayCancelRepo.put(s.runId, A_NEXT, by)
    expect(assumedOf(await s.partsAt(A_NEXT)).early).toEqual([])
  })

  test('neither the warning of a typed fill nor "settled by fills" names it', async () => {
    for (const [cancel, warned, settled] of [[false, [A_DAY], [A_DAY]], [true, [], []]] as const) {
      const s = await assumedHttp()
      await s.hold(100)
      await s.sent(A_DAY, DAY_ORDERS)
      await s.close(A_DAY, 310_200n, 318_000n)
      if (cancel) await s.f.repos.ibDayCancelRepo.put(s.runId, A_DAY, by)
      expect((await s.detail()).warnDays.map((d: { date: string }) => d.date)).toEqual([...warned])
      expect((await s.addFill(fillBody('sell', 25, '33.1', A_DAY, 'quarter'))).status).toBe(201)
      expect((await s.detail()).settledByFills.map((d: { date: string }) => d.date)).toEqual([...settled])
    }
  })

  test('a screenshot of it expects nothing: its row is loose, and confirming it books a fill of no order', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 310_200n, 365_000n)
    await t.f.repos.ibDayCancelRepo.put(t.runId, A_DAY, by)
    const days = await loadDaysExpected(t.run, [A_DAY], t.f.repos)
    expect(days.get(A_DAY)).toMatchObject({ rows: null, checked: true })
    const row = { id: 1, side: 'sell' as const, shares: 75, price: 362_000n, filledOn: A_DAY, orderPrice: 362_000n, dateRead: true }
    expect(labelRows([row], days, []).get(1)).toEqual({ label: 'no-orders', row: null })
    const id = await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n, filledOn: A_DAY })
    await bookRow(t, id)
    expect((await t.f.repos.ibFillRepo.listForRun(t.runId)).at(-1)).toMatchObject({ side: 'sell', shares: 75, filledOn: A_DAY, source: 'capture', orderKind: null })
  })
})

describe('the morning after a cancelled day plans on books that hold none of the void orders, with no settle', () => {
  let restore: () => void
  beforeEach(() => { restore = silence() })
  afterEach(() => restore())

  /** The next morning, 2026-12-09, with `close` for 12-08: a low that would fill the void buys and a high that would fill the void take-profit. */
  async function nextMorning(d: Awaited<ReturnType<typeof fixedDay>>, close: bigint) {
    await d.f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate: IB_TODAY, close, high: close * 2n })
    d.deps.now = () => new Date(nyInstant(NEXT, '04:30') * 1000)
    d.deps.today = () => NEXT
    d.deps.fetchLastClose = async () => ({ date: IB_TODAY, close })
    d.deps.fetchPriceOfToday = async () => priceOfToday(close + close / 100n, NEXT)
    const told = d.sent.length
    expect(await runIbMorning(d.deps, { kind: 'early' })).toMatchObject({ sent: 1, failed: 0 })
    const { plan, books } = await loadIbDetail((await d.f.repos.ibRunRepo.get(d.runId))!, d.plans)
    expect([plan.date, plan.blocked, plan.assumedDays]).toEqual([NEXT, null, []])
    expect(d.f.ib.settled).toEqual([])
    expect(d.f.ib.plans.filter((p) => p.tradeDate === NEXT)).toHaveLength(2)
    expect(d.sent.length).toBeGreaterThan(told)
    return books.shares
  }

  test('cancelled by a split, answered, the day hold run out', async () => {
    const d = await fixedDay()
    await record(d.f)
    await cancelForSplit(d.after, { ticker: 'TQQQ', effectiveOn: IB_TODAY }, 'a recorded split')
    // The owner's answer: "fix shares and price", after the close, so that the day stays void. Its hold ends on 12-09, and no other hold is open.
    d.at('16:05')
    expect((await d.req('POST', `/api/ib/runs/${d.runId}/corrections`, { kind: 'manual', effectiveOn: IB_TODAY, shares: 20, avgPrice: '5' })).status).toBe(201)
    expect(d.f.ib.cancels.map((c) => c.by.cause)).toEqual(['split'])
    expect((await d.f.repos.ibHoldRepo.listForRun(d.runId)).map((h) => [h.reason, h.toDate])).toEqual([['no-data', NEXT]])
    expect(await nextMorning(d, 50_000n)).toBe(20)
  })

  test("cancelled by the owner's pause, resumed", async () => {
    const d = await fixedDay()
    d.at('11:00')
    expect((await pause(d)).status).toBe(200)
    d.at('11:05')
    expect((await resume(d)).status).toBe(200)
    expect(d.f.ib.cancels.map((c) => c.by.cause)).toEqual(['pause'])
    expect(await nextMorning(d, 100_000n)).toBe(10)
  })
})
