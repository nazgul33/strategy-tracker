import { describe, expect, test } from 'bun:test'
import { order } from './ib-assumed-fixture'
import { REACHED, TP_PRICE, TUE, WED, setup } from './ib-after-candles-fixture'

// Tuesday's orders sell the whole holding of 100 at 36.20; Wednesday's orders went out on that sale being uncertain.
const SELL_ALL = [order('sell', 'limit', 'take-profit', TP_PRICE, 100)]
const WED_ORDERS = [order('buy', 'loc', 'main', 310_000n, 12)]

async function waiting() {
  const t = await setup({ tuesday: SELL_ALL })
  await t.sentAt(WED, '04:30', WED_ORDERS)
  t.candle(TUE, '17:30', 'post', REACHED) // the candle that arrives late: the sale of the whole holding is reached
  const marked = () => t.f.repos.ibDayNoticeRepo.has(t.runId, WED, 'books-changed')
  return { ...t, marked }
}

describe('a sale the candles show, which ends the cycle', () => {
  test('is told once with the ended line and the settle buttons, and no orders are sent', async () => {
    const t = await waiting()
    const before = structuredClone(t.f.ib.plans)
    expect(await t.step()).toBe(1)
    expect(t.rows()).toEqual([['morning', TUE], ['morning', WED], ['changed', WED]])
    expect(t.messages).toHaveLength(1)
    const [message] = t.messages
    expect(message!.chatId).toBe('c1')
    expect(message!.text).toContain('no longer match the books')
    expect(message!.text).toContain('belong to a finished cycle')
    expect(message!.text).not.toContain('Infinite Buying orders for')
    expect(message!.extra).toEqual({ reply_markup: { inline_keyboard: [[{ text: 'Filled as assumed', callback_data: `ib:f:${t.runId}:${TUE}` }]] } })
    expect(t.f.ib.plans).toEqual(before)
    expect(t.f.notifications.map((n) => [n.runId, n.chatId])).toEqual([[t.runId, 'c1']])
    expect(await t.marked()).toBe(true)

    expect(await t.step()).toBe(0)
    expect(t.messages).toHaveLength(1)
  })

  test('with no orders sent for the order day, and before the candle arrives, nothing is told', async () => {
    const none = await setup({ tuesday: SELL_ALL })
    none.candle(TUE, '17:30', 'post', REACHED)
    expect(await none.step()).toBe(0)
    expect(none.messages).toEqual([])

    const early = await setup({ tuesday: SELL_ALL })
    await early.sendMorning()
    expect(await early.step()).toBe(0)
    expect(early.messages).toEqual([])
  })

  test('a step taken over while it served a run tells nobody: the check is made again right before the claim', async () => {
    const t = await waiting()
    let checks = 0
    expect(await t.step(undefined, () => checks++ < 1)).toBe(0) // current before the run, no longer before the claim
    expect(checks).toBe(2)
    expect(t.messages).toEqual([])
    expect(await t.marked()).toBe(false)
    expect(await t.step()).toBe(1)
  })
})
