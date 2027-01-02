import { describe, expect, test } from 'bun:test'
import type { NewOrder } from '../src/domain/repo-types'
import { ordersOutOf } from '../src/domain/orders-out'
import { scaleOrders } from '../src/domain/today-answer'
import { vrPauseRun } from '../src/domain/vr/split-read'
import { KINDS, PREV, TODAY, splitWorld } from './split-open-fixture'
import { cycle1, openCycle } from './vr-day-fixture'
import { vrSplitFixture } from './vr-split-fixture'

const order = (runId: number, kind: NewOrder['kind'], limitPrice: bigint, shares: number, patch: Partial<NewOrder> = {}): NewOrder =>
  ({ runId, tradeDate: TODAY, kind, bucketIdx: 0, limitPrice, shares, status: 'open', ...patch })

const MR_OUT = [
  { side: 'buy', type: 'loc', shares: 14, price: 612_000n, then: null },
  { side: 'sell', type: 'loc', shares: 30, price: 660_000n, then: null },
  { side: 'sell', type: 'stop', shares: 30, price: 500_000n, then: null },
  { side: 'sell', type: 'market', shares: 5, price: null, then: null },
] as const

describe('ordersOutOf: mean reversion', () => {
  async function world() {
    const w = splitWorld()
    const r = await w.run('mr')
    await w.repos.orderRepo.insertMany([
      order(r.id, 'buy_loc', 612_000n, 14), order(r.id, 'sell_loc', 660_000n, 30), order(r.id, 'stop_sell', 500_000n, 30), order(r.id, 'market_sell', 0n, 5),
      order(r.id, 'buy_loc', 1n, 1, { tradeDate: PREV }), order(r.id, 'buy_loc', 2n, 2, { status: 'cancelled' }),
    ])
    return { w, r }
  }

  test('the open rows of today', async () => {
    const { w, r } = await world()
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([...MR_OUT])
  })

  test('the rows the split voided, while none is open', async () => {
    const { w, r } = await world()
    await w.repos.splitEventRepo.open({
      runId: r.id, effectiveOn: TODAY, found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1, voidMrDay: TODAY,
    })
    expect(w.f.orders.filter((o) => o.status === 'open' && o.tradeDate === TODAY)).toEqual([])
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([...MR_OUT])
  })

  test('after two voidings of one day, the rows of the newer one only', async () => {
    const { w, r } = await world()
    const voidUnder = (effectiveOn: string) => w.repos.splitEventRepo.open({
      runId: r.id, effectiveOn, found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1, voidMrDay: TODAY,
    })
    await voidUnder(TODAY)
    await w.repos.orderRepo.insertMany([order(r.id, 'buy_loc', 306_000n, 28)])
    // The second voiding is of the split with the earlier day.
    await voidUnder(PREV)
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([{ side: 'buy', type: 'loc', shares: 28, price: 306_000n, then: null }])
  })
})

describe('ordersOutOf: value rebalancing', () => {
  test('the rungs of the current ladder that no fill took, buys first', async () => {
    const w = splitWorld()
    const r = await w.run('vr', 100)
    await openCycle(w.f, cycle1(r.id, { scheduledStart: '2027-02-01', startDate: '2027-02-01' }))
    const before = await ordersOutOf(w.repos, r, TODAY)
    const sells = before.filter((o) => o.side === 'sell')
    const buys = before.filter((o) => o.side === 'buy')
    expect(sells.length).toBeGreaterThan(1)
    expect(buys.length).toBeGreaterThan(0)
    expect(before).toEqual([...buys, ...sells])
    expect(before.every((o) => o.type === 'limit' && o.price !== null && o.then === null)).toBe(true)

    await w.repos.vrFillRepo.insert({ runId: r.id, side: 'sell', shares: sells[0]!.shares, price: sells[0]!.price!, fee: 0, filledOn: TODAY, source: 'manual' })
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([...buys, ...sells.slice(1)])
  })

  test('without the answer being followed it is the ladder he placed, and the new terms come behind it once', async () => {
    const w = splitWorld()
    const r = await w.run('vr', 100)
    await openCycle(w.f, cycle1(r.id, { scheduledStart: '2027-02-01', startDate: '2027-02-01' }))
    const placed = await ordersOutOf(w.repos, r, TODAY)
    w.answer(r.id, { kind: 'edited', sharesBefore: 100, sharesAfter: 200 })
    const followed = w.f.runSplits.answers.at(-1)!.id
    expect(await ordersOutOf(w.repos, r, TODAY)).not.toEqual(placed)
    const out = await ordersOutOf(w.repos, r, TODAY, followed)
    expect(out).toEqual(placed)
    const [first] = scaleOrders(out, { numerator: 2, denominator: 1 })
    expect(first!.then!.shares).toBe(placed[0]!.shares * 2)
    expect(first!.then!.price! * 2n - placed[0]!.price!).toBeLessThan(200n)
    expect(placed[0]!.price! - first!.then!.price! * 2n).toBeLessThan(200n)
  })

  // The ladder of the fixture: buy 1 @ 75.66 and 1 @ 74.91, sell 33 @ 102.34 and 33 @ 152.75. The answer counts 2 for 1 from TODAY.
  test.each([
    ['buy', 2, 378_300n],
    ['sell', 66, 511_700n],
    ['sell', 1, 511_700n],
  ] as const)('a %s of %i booked today in the new terms takes no rung of the ladder from before the answer', async (side, shares, price) => {
    const x = await vrSplitFixture()
    x.w.recorded()
    await x.pause()
    await x.confirm()
    const followed = x.f.runSplits.answers.at(-1)!.id
    await x.fill(side, shares, TODAY, price)
    const out = await ordersOutOf(x.repos, vrPauseRun(x.run()), TODAY, followed)
    expect(out.map((o) => [o.side, o.shares, o.price])).toEqual([
      ['buy', 1, 756_600n], ['buy', 1, 749_100n], ['sell', 33, 1_023_400n], ['sell', 33, 1_527_500n],
    ])
  })
})

describe('ordersOutOf: infinite buying', () => {
  const dto = (side: 'buy' | 'sell', type: 'loc' | 'moc' | 'limit', price: bigint | null, shares: number) =>
    ({ side, type, kind: type === 'limit' ? 'take-profit' : 'main', price: price === null ? null : price.toString(), shares, remarks: [] })
  const part = (runId: number, name: 'limit' | 'close', orders: unknown[]) => ({
    runId, tradeDate: TODAY, part: name, cycleSeq: 1, ordersJson: JSON.stringify(orders), stateJson: '{}', explainJson: '[]', price: null,
    engineVersion: 3, fixedAt: 1,
  })
  const LIVE = [
    { side: 'sell', type: 'limit', shares: 30, price: 660_000n, then: null },
    { side: 'buy', type: 'loc', shares: 14, price: 612_000n, then: null },
    { side: 'sell', type: 'market', shares: 7, price: null, then: null },
  ] as const

  async function world() {
    const w = splitWorld()
    const r = await w.run('ib')
    w.f.ib.plans.push(
      { id: 1, ...part(r.id, 'limit', [dto('sell', 'limit', 660_000n, 30)]) },
      { id: 2, ...part(r.id, 'close', [dto('buy', 'loc', 612_000n, 14), dto('sell', 'moc', null, 7)]) },
    )
    const mark = () => { w.f.ib.cancels.push({ runId: r.id, tradeDate: TODAY, by: { cause: 'split', splitOn: TODAY } }) }
    return { w, r, mark }
  }

  test('the live parts of today, the limit part first, also under a cancel mark', async () => {
    const { w, r, mark } = await world()
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([...LIVE])
    mark()
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([...LIVE])
  })

  test('the live parts stand for the day, not the voided ones before them', async () => {
    const { w, r, mark } = await world()
    w.f.ib.plans.push({ id: 3, ...part(r.id, 'close', [dto('buy', 'loc', 1n, 1)]), voided: 1 })
    mark()
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([...LIVE])
  })

  test('with no live part, the newest voided ones while the day has its mark', async () => {
    const { w, r, mark } = await world()
    w.f.ib.plans.length = 0
    w.f.ib.plans.push(
      { id: 3, ...part(r.id, 'close', [dto('buy', 'loc', 1n, 1)]), voided: 1 },
      { id: 4, ...part(r.id, 'close', [dto('buy', 'loc', 612_000n, 14)]), voided: 2 },
    )
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([])
    mark()
    expect(await ordersOutOf(w.repos, r, TODAY)).toEqual([LIVE[1]])
  })
})

describe('ordersOutOf with nothing out', () => {
  test.each(KINDS)('a %s run: empty', async (kind) => {
    const w = splitWorld()
    expect(await ordersOutOf(w.repos, await w.run(kind), TODAY)).toEqual([])
  })
})
