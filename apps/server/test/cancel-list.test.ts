// The one list of the orders to cancel: what a run page shows and what the pause message names.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { splitOrderText } from '@st/telegram/split-pause'
import { nyNowOf } from '../src/domain/ib/order-day'
import { cancelListOf, ordersOutOf } from '../src/domain/orders-out'
import { pauseRunOf, type PauseStrategy } from '../src/domain/split-open'
import { openSplitEvents } from '../src/wire/split-events'
import { LIST, TODAY, tellWorld, type TellWorld } from './split-tell-fixture'
import { vrSplitFixture } from './vr-split-fixture'

let quiet: { mockRestore(): void }[] = []
beforeEach(() => { quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(console, 'log').mockImplementation(() => {})] })
afterEach(() => { for (const s of quiet) s.mockRestore() })

const now = (x: TellWorld) => nyNowOf(x.deps)
const listOf = async (x: TellWorld, runId: number) => cancelListOf(x.w.repos, (await pauseRunOf(x.w.repos, runId))!, now(x))
const text = (orders: Parameters<typeof splitOrderText>[0][]) => orders.map((o) => splitOrderText(o, 'en')).join(', ')
const NOTHING = { orders: [], unreadable: false }
/** 16:00 New York of TODAY. */
const AFTER_CLOSE = '2027-02-10T21:00:00Z'

async function one(kind: PauseStrategy, shares = 30) {
  const x = tellWorld()
  const run = await x.run(kind, shares)
  await x.orders(kind, run.id)
  return { x, run }
}

describe('cancelListOf', () => {
  test.each(['mr', 'vr', 'ib'] as const)('a %s run: what is out', async (kind) => {
    const { x, run } = await one(kind)
    const list = await listOf(x, run.id)
    expect({ ...list, orders: text(list.orders) }).toEqual({ orders: LIST[kind], unreadable: false })
    expect(list.orders.every((o) => o.then === null)).toBe(true)
  })

  test.each(['mr', 'ib'] as const)('a %s run after the close: nothing', async (kind) => {
    const { x, run } = await one(kind)
    x.clock.at = new Date(AFTER_CLOSE)
    expect(await listOf(x, run.id)).toEqual(NOTHING)
  })

  test('a vr run after the close: the rungs stand', async () => {
    const { x, run } = await one('vr')
    x.clock.at = new Date(AFTER_CLOSE)
    expect(text((await listOf(x, run.id)).orders)).toBe(LIST.vr)
  })

  test('an IB day with a part that cannot be read: unreadable, no orders', async () => {
    const { x, run } = await one('ib')
    x.w.f.ib.plans.find((p) => p.part === 'limit')!.ordersJson = '{'
    expect(await listOf(x, run.id)).toEqual({ orders: [], unreadable: true })
  })

  test('a VR run answered by itself: the ladder as he placed it, not as a fill of today makes it read', async () => {
    const v = await vrSplitFixture({ shares: 0 })
    v.w.recorded()
    await v.pause()
    expect(await v.event()).toMatchObject({ closedBy: 'answered' })
    await v.fill('buy', 10, TODAY, 600_000n)
    const run = (await pauseRunOf(v.repos, v.runId))!
    expect(await ordersOutOf(v.repos, run, TODAY)).not.toEqual([])
    expect(await cancelListOf(v.repos, run, nyNowOf(v.deps))).toEqual(NOTHING)
    expect(await cancelListOf(v.repos, run, nyNowOf(v.deps), await v.event())).toEqual(NOTHING)
  })
})

describe('the pause message names the orders of cancelListOf', () => {
  const LEAD = 'Cancel at the broker, if they are still there: '
  const named = (x: TellWorld) => x.sent[0]!.text.split('\n').find((l) => l.startsWith(LEAD))!.slice(LEAD.length, -1)
  async function check(x: TellWorld, runId: number) {
    await openSplitEvents(x.deps)
    expect(x.sent).toHaveLength(1)
    const list = await listOf(x, runId)
    expect(list.orders.length).toBeGreaterThan(0)
    expect(named(x)).toBe(text(list.orders))
  }

  test.each(['mr', 'vr', 'ib'] as const)('%s, recorded', async (kind) => {
    const { x, run } = await one(kind)
    x.w.recorded()
    await check(x, run.id)
  })

  test('vr with a fill of today', async () => {
    const { x, run } = await one('vr')
    await x.w.repos.vrFillRepo.insert({ runId: run.id, side: 'sell', shares: 5, price: 660_000n, fee: 0, filledOn: TODAY, source: 'manual' })
    x.w.recorded()
    await check(x, run.id)
  })

  test('mr answered by itself', async () => {
    const x = tellWorld()
    const run = await x.run('mr', 0)
    await x.w.repos.orderRepo.insertMany([{ runId: run.id, tradeDate: TODAY, kind: 'buy_loc', bucketIdx: 1, limitPrice: 612_000n, shares: 14, status: 'open' }])
    x.w.recorded()
    await check(x, run.id)
    expect(await x.eventOf(run.id)).toMatchObject({ closedBy: 'answered' })
  })
})
