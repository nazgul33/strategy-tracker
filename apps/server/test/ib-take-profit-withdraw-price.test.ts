import { describe, expect, test } from 'bun:test'
import { order } from './ib-assumed-fixture'
import { REACHED, TP_PRICE, WED, setup, type Setup } from './ib-take-profit-fixture'
import { quietly } from './split-recorder-fixture'

const withdrawn = (price: string) =>
  `Tq (TQQQ): corrected price data no longer shows today's take-profit price ${price} reached. The earlier line about it no longer holds: nothing is assumed sold today. If the order filled, book it on the run's page.`
const LOWERED = 515_000n
const NEW_PRICE = 530_000n

/** The line told at $52.10, then changed orders with a $53.00 take-profit go out, then the stored candle reaches neither. */
async function moved(between: (t: Setup) => Promise<void> = async () => {}) {
  const t = await setup()
  await t.withOrders()
  t.candle(WED, '10:00', 'regular', REACHED)
  expect(await t.step()).toBe(1)
  await between(t)
  await t.sentAt(WED, '11:00', [order('sell', 'limit', 'take-profit', NEW_PRICE, 10)], { kind: 'resend' })
  t.f.bars.rows.length = 0
  t.candle(WED, '10:00', 'regular', LOWERED)
  t.at('11:33')
  return t
}

const mark = (t: Setup) => t.f.repos.ibDayNoticeRepo.get(t.runId, WED, 'take-profit')

describe('the price a withdrawn take-profit line names', () => {
  test('the price that was told, not the newest order list\'s', async () => {
    const t = await moved()
    await t.step()
    expect(t.sent.at(-1)).toBe(withdrawn('$52.10'))
    expect(await t.marked()).toBe(false)
  })

  test('a line that recorded nothing puts the mark back with its price, and the retry names it', async () => {
    const t = await moved()
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    await quietly(() => t.step())
    expect(await mark(t)).toEqual({ price: TP_PRICE })

    t.f.repos.notificationRepo.insert = insert
    t.at('12:03')
    await t.step()
    expect(t.sent.at(-1)).toBe(withdrawn('$52.10'))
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
})
