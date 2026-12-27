import { describe, expect, test } from 'bun:test'
import { renderIbTakeProfit } from '@st/telegram/ib'
import { notifyIbTakeProfit } from '../src/wire/ib-take-profit-notice'
import { secondRun } from './ib-after-candles-fixture'
import { A_START, A_TICKER, assumedOf } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { ASSUMED_LINE, ORDERS, REACHED, THU, TP_PRICE, WED, setup } from './ib-take-profit-fixture'
import { quietly } from './split-recorder-fixture'

// Two runs on the ticker, both with the day's orders sent and a candle that reached the price: each is due one line.
async function twoRuns() {
  const t = await setup()
  await t.withOrders()
  t.candle(WED, '08:30', 'pre', REACHED)
  const second = await secondRun(t.f)
  const k2 = candlesKit(t.f, second, A_TICKER)
  await k2.fill('buy', 100, 315_000n, A_START)
  await k2.sentAt(WED, '04:30', ORDERS)
  return { ...t, second }
}

describe('the line that tells that a take-profit price was reached', () => {
  test('a regular candle of 10:00 that reached the price: one line at the 10:33 run, with its mark and its record', async () => {
    const t = await setup()
    await t.withOrders()
    t.candle(WED, '10:00', 'regular', REACHED)
    expect(await t.step()).toBe(1)
    expect(t.sent).toEqual([ASSUMED_LINE('10:00', 'regular session')])
    expect(await t.marked()).toBe(true)
    expect(t.f.notifications.map((n) => [n.runId, n.chatId, n.text])).toEqual([[t.runId, 'c1', ASSUMED_LINE('10:00', 'regular session')]])
  })

  test('the next run of the day tells nothing, and nothing is told when the price was not reached', async () => {
    const t = await setup()
    await t.withOrders()
    expect(await t.step()).toBe(0)
    t.candle(WED, '10:00', 'regular', TP_PRICE - 1n)
    expect(await t.step()).toBe(0)
    expect(await t.marked()).toBe(false)
    t.candle(WED, '10:30', 'regular', REACHED)
    t.at('11:03')
    expect(await t.step()).toBe(1)
    t.at('11:33')
    expect(await t.step()).toBe(0)
    expect(t.sent).toHaveLength(1)
  })

  test('a broadcast that recorded nothing writes no mark, and the next call tells', async () => {
    const t = await setup()
    await t.withOrders()
    t.candle(WED, '10:00', 'regular', REACHED)
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    expect((await quietly(() => t.step())).out).toBe(0)
    expect(await t.marked()).toBe(false)
    t.f.repos.notificationRepo.insert = insert
    const before = t.sent.length // sent to the chat though not recorded
    t.at('11:03')
    expect(await t.step()).toBe(1)
    expect(t.sent.slice(before)).toEqual([ASSUMED_LINE('10:00', 'regular session')])
    expect(await t.marked()).toBe(true)
  })

  test('a paused run is told, a closed run is not', async () => {
    const t = await setup()
    await t.withOrders()
    t.candle(WED, '10:00', 'regular', REACHED)
    await t.f.repos.ibRunRepo.updateStatus(t.runId, 'paused', null)
    expect(await t.step()).toBe(1)

    const c = await setup()
    await c.withOrders()
    c.candle(WED, '10:00', 'regular', REACHED)
    await c.f.repos.ibRunRepo.updateStatus(c.runId, 'closed', null)
    expect(await c.step()).toBe(0)
    expect(c.sent).toEqual([])
    expect(await c.marked()).toBe(false)
  })

  test('a day whose sale does not fit the books (misfit) is told once with the misfit line; a booked take-profit stands', async () => {
    const t = await setup()
    await t.withOrders()
    await t.fill('sell', 95, 330_000n, '2026-12-08')
    t.candle(WED, '10:00', 'regular', REACHED)
    expect(await t.step()).toBe(1)
    expect(await t.marked()).toBe(true)
    expect(t.sent).toEqual([
      'Tq (TQQQ): the take-profit price $52.10 was reached in the half hour from 10:00 New York (regular session), but the run\'s fills do not hold with that sale, so nothing is assumed sold. If the order filled, book it on the run\'s page.',
    ])
    t.at('10:48')
    expect(await t.step()).toBe(0)
    expect(t.sent).toHaveLength(1)

    const b = await setup()
    await b.withOrders()
    b.candle(WED, '10:00', 'regular', REACHED)
    await b.fill('sell', 10, TP_PRICE, WED, 'take-profit')
    expect(await b.step()).toBe(0)
    expect(await b.marked()).toBe(false)
    expect(b.sent).toEqual([])
  })

  test('the Korean misfit line has no placeholder left and names the figures', () => {
    const ko = renderIbTakeProfit(
      { name: 'Tq', ticker: 'TQQQ', price: 521_000n, shares: 10, date: WED, kind: 'misfit', seen: { by: 'candle', at: '2026-12-09T15:00:00.000Z', session: 'regular' } },
      'ko',
    )
    expect(ko).not.toContain('{')
    expect(ko).toContain('Tq (TQQQ)')
    expect(ko).toContain('$52.10')
    expect(ko).toContain('10:00(뉴욕 시간)')
    expect(ko).toContain('정규장')
  })

  test('after the close is stored, a day the books cannot carry (misfit) keeps its filled take-profit row but is not told and keeps no mark', async () => {
    const t = await setup()
    await t.withOrders()
    await t.fill('sell', 95, 330_000n, '2026-12-08')
    t.candle(WED, '10:00', 'regular', REACHED, 5, 330_000n)
    await t.close(WED, 330_000n, REACHED) // above the main buy's limit: only the sale would be assumed, with 5 shares left
    const day = assumedOf(await t.partsAt(THU)).days[0]!
    expect(day.flag).toBe('misfit')
    expect(day.rows.find((r) => r.order.kind === 'take-profit')).toMatchObject({ outcome: 'filled', seen: { by: 'candle', session: 'regular' } })
    t.at('17:03')
    expect(await t.step()).toBe(0)
    expect(await t.marked()).toBe(false)
    expect(t.sent).toEqual([])
  })

  test('a run with no row sent today (blocked by an expected split, say) is not told', async () => {
    const t = await setup()
    await t.sentAt('2026-12-08', '04:30', ORDERS)
    t.candle(WED, '10:00', 'regular', REACHED)
    expect(await t.step()).toBe(0)
    expect(t.sent).toEqual([])
  })

  test('after the close is stored, a post candle that reached the price: one line that says after hours', async () => {
    const t = await setup()
    await t.withOrders()
    t.candle(WED, '10:00', 'regular', TP_PRICE - 1n, 5, 310_200n)
    t.candle(WED, '17:30', 'post', REACHED, 5, 310_200n)
    await t.close(WED, 310_200n, TP_PRICE - 1n)
    t.at('17:43')
    expect(await t.step()).toBe(1)
    expect(t.sent).toEqual([ASSUMED_LINE('17:30', 'after hours')])
  })

  test('told at 10:33 for a regular candle, a post candle that reaches it later adds nothing', async () => {
    const t = await setup()
    await t.withOrders()
    t.candle(WED, '10:00', 'regular', REACHED, 5, 310_200n)
    expect(await t.step()).toBe(1)
    t.candle(WED, '17:30', 'post', REACHED, 5, 310_200n)
    await t.close(WED, 310_200n, REACHED)
    t.at('17:43')
    expect(await t.step()).toBe(0)
    expect(t.sent).toHaveLength(1)
  })

  test('the day\'s high alone: the line says the regular session and the high', async () => {
    const t = await setup()
    await t.withOrders()
    await t.close(WED, 310_200n, REACHED)
    t.at('17:03')
    expect(await t.step()).toBe(1)
    expect(t.sent).toEqual([
      'Tq (TQQQ): the take-profit price $52.10 was reached in the regular session (the day\'s high was $52.30). 10 sh are assumed sold at $52.10. If it filled otherwise, type the fill on the run\'s page. If it did not fill, use "Edit and book" there once the day is over.',
    ])
  })

  test('a take-profit filled by the close alone (no stored high, no candle) says nothing of where: not told', async () => {
    const t = await setup()
    await t.withOrders()
    await t.close(WED, 525_000n)
    t.at('17:03')
    expect(await t.step()).toBe(0)
    expect(await t.marked()).toBe(false)
  })

  test('a run that fails to read is logged once and left for the next call', async () => {
    const t = await setup()
    await t.withOrders()
    t.candle(WED, '10:00', 'regular', REACHED)
    const list = t.f.repos.ibDayLogRepo.latestForDate
    let first = true
    t.f.repos.ibDayLogRepo.latestForDate = async (...args) => {
      if (first) { first = false; throw new Error('database down') }
      return list(...args)
    }
    const r = await quietly(() => t.step())
    expect(r.out).toBe(0)
    expect(r.logged).toBe(1)
    expect(await t.step()).toBe(1)
  })
})

describe('the take-profit step and a job run that was taken over', () => {
  test('a step that is no longer current stops before the next run', async () => {
    const t = await twoRuns()
    let checks = 0
    expect(await notifyIbTakeProfit(t.deps, () => checks++ < 1)).toBe(1)
    expect(t.sent).toHaveLength(1)
    expect(await t.f.repos.ibDayNoticeRepo.has(t.runId, WED, 'take-profit')).toBe(true)
    expect(await t.f.repos.ibDayNoticeRepo.has(t.second, WED, 'take-profit')).toBe(false)

    // current again (the run that took over): the run that was left is told, the first is not told twice
    expect(await notifyIbTakeProfit(t.deps)).toBe(1)
    expect(t.sent).toHaveLength(2)
  })
})
