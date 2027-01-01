import { describe, expect, spyOn, test } from 'bun:test'
import { order } from './ib-assumed-fixture'
import { ASSUMED_LINE, ORDERS, REACHED, TP_PRICE, WED, setup, type Setup } from './ib-take-profit-fixture'
import { quietly } from './split-recorder-fixture'

const withdrawn = (price: string) =>
  `Tq (TQQQ): corrected price data no longer shows today's take-profit price ${price} reached. The earlier line about it no longer holds: nothing is assumed sold today. If the order filled, book it on the run's page.`
const WITHDRAWN = withdrawn('$52.10')
const LOWERED = 515_000n
const NEW_PRICE = 530_000n

/** The stored 10:00 candle written again with another high. */
const rewrite = (t: Setup, high: bigint) => {
  t.f.bars.rows.length = 0
  t.candle(WED, '10:00', 'regular', high)
}

async function told() {
  const t = await setup()
  await t.withOrders()
  t.candle(WED, '10:00', 'regular', REACHED)
  expect(await t.step()).toBe(1)
  expect(await t.marked()).toBe(true)
  expect(await mark(t)).toEqual({ price: TP_PRICE })
  return t
}

/**
 * An old day: the line was told at $52.10 and changed orders with a $53.00 take-profit went out, all before the parts were stored. The stored
 * candle reaches neither.
 */
async function moved(between: (t: Setup) => Promise<void> = async () => {}) {
  const t = await setup()
  await t.f.repos.ibDayNoticeRepo.put(t.runId, WED, 'take-profit', TP_PRICE)
  await t.oldDayAt(WED, ['04:30', ORDERS], ['11:00', [order('sell', 'limit', 'take-profit', NEW_PRICE, 10)]])
  await between(t)
  t.candle(WED, '10:00', 'regular', LOWERED)
  t.at('11:33')
  return t
}

const mark = (t: Setup) => t.f.repos.ibDayNoticeRepo.get(t.runId, WED, 'take-profit')

describe('a take-profit line that the stored prices no longer back', () => {
  test('a lowered candle after a told line sends the withdrawn line once and removes the mark; a later run that shows the price reached again tells it again', async () => {
    const t = await told()
    rewrite(t, LOWERED)
    t.at('11:03')
    await t.step()
    expect(t.sent.at(-1)).toBe(WITHDRAWN)
    expect(t.sent).toHaveLength(2)
    expect(await t.marked()).toBe(false)
    expect(t.f.notifications.map((n) => n.text).at(-1)).toBe(WITHDRAWN)

    t.at('11:33')
    expect(await t.step()).toBe(0)
    expect(t.sent).toHaveLength(2)

    rewrite(t, REACHED)
    t.at('12:03')
    expect(await t.step()).toBe(1)
    expect(t.sent.at(-1)).toBe(ASSUMED_LINE('10:00', 'regular session'))
    expect(await t.marked()).toBe(true)
  })

  test('a day settled meanwhile with the price still reached sends no withdrawal', async () => {
    for (const settle of [(t: Setup) => t.mark(WED, 'assumed'), (t: Setup) => t.fill('buy', 12, 314_000n, WED, 'main')]) {
      const t = await told()
      await settle(t)
      t.at('11:03')
      expect(await t.step()).toBe(0)
      expect(t.sent).toHaveLength(1)
      expect(await t.marked()).toBe(true)
    }
  })

  test('the price that was told, not the newest order list\'s', async () => {
    const t = await moved()
    await t.step()
    expect(t.sent.at(-1)).toBe(withdrawn('$52.10'))
    expect(await t.marked()).toBe(false)
  })

  test('a broadcast that recorded nothing keeps the mark with its price, and the next run tries again and names it', async () => {
    const t = await moved()
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    await quietly(() => t.step())
    expect(await mark(t)).toEqual({ price: TP_PRICE })

    t.f.repos.notificationRepo.insert = insert
    const before = t.sent.length // sent to the chat though not recorded
    t.at('12:03')
    await t.step()
    expect(t.sent.slice(before)).toEqual([withdrawn('$52.10')])
    expect(await t.marked()).toBe(false)
  })

  test('a mark kept without a price (before migration 0059) is worded with the newest order list\'s price', async () => {
    const t = await moved(async (t) => {
      await t.f.repos.ibDayNoticeRepo.remove(t.runId, WED, 'take-profit')
      await t.f.repos.ibDayNoticeRepo.put(t.runId, WED, 'take-profit')
    })
    expect(await mark(t)).toEqual({ price: null })
    await t.step()
    expect(t.sent.at(-1)).toBe(withdrawn('$53.00'))
    expect(await t.marked()).toBe(false)
  })

  test.each([
    ['one with no placed take-profit', [order('buy', 'loc', 'main', 314_000n, 12)], undefined],
    ['of an earlier cycle', ORDERS, 0],
  ] as const)('an old day whose newest sent row is %s: no line, the mark stays', async (_what, orders, cycleSeq) => {
    // Told, then sent again, all before the parts were stored.
    const t = await setup()
    await t.f.repos.ibDayNoticeRepo.put(t.runId, WED, 'take-profit', TP_PRICE)
    await t.oldDayAt(WED, ['04:30', ORDERS], ['09:00', [...orders], cycleSeq])
    t.candle(WED, '10:00', 'regular', LOWERED)
    t.at('11:03')
    expect(await t.step()).toBe(0)
    expect(t.sent).toEqual([])
    expect(await t.marked()).toBe(true)
  })

  test('today after 16:00, settled by a typed fill (no settle mark): the parts\' candles are used, no extra read', async () => {
    const t = await told()
    await t.fill('buy', 12, 314_000n, WED, 'main')
    rewrite(t, LOWERED)
    const barsOn = spyOn(t.f.repos.priceBarRepo, 'barsOn')
    t.at('17:03')
    await t.step()
    expect(t.sent.at(-1)).toBe(WITHDRAWN)
    expect(await t.marked()).toBe(false)
    expect(barsOn).toHaveBeenCalledTimes(1)
  })

  test('today after 16:00, settled by a mark: its candles are read once more, as the parts leave them out', async () => {
    const t = await told()
    await t.mark(WED, 'assumed')
    rewrite(t, LOWERED)
    const barsOn = spyOn(t.f.repos.priceBarRepo, 'barsOn')
    t.at('17:03')
    await t.step()
    expect(t.sent.at(-1)).toBe(WITHDRAWN)
    expect(barsOn).toHaveBeenCalledTimes(3) // the parts' own, the withdrawal's, and `settledTold`'s once the mark is removed
    expect(barsOn.mock.calls[1]).toEqual(['TQQQ', [WED]])
  })

  test('a run with no mark sends nothing and reads the candles once, and so does a marked day the parts already carry', async () => {
    const t = await setup()
    await t.withOrders()
    t.candle(WED, '10:00', 'regular', LOWERED)
    const barsOn = spyOn(t.f.repos.priceBarRepo, 'barsOn')
    expect(await t.step()).toBe(0)
    expect(t.sent).toEqual([])
    expect(barsOn).toHaveBeenCalledTimes(1)

    const m = await told()
    const marked = spyOn(m.f.repos.priceBarRepo, 'barsOn')
    rewrite(m, LOWERED)
    m.at('11:03')
    await m.step()
    expect(marked).toHaveBeenCalledTimes(1)
  })
})
