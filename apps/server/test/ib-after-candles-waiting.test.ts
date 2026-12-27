import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { renderIbSkipped } from '@st/telegram/ib'
import { nyNowOf } from '../src/domain/ib/order-day'
import { unsettledWithSent } from '../src/domain/ib/resend'
import { waitingNotice } from '../src/pipeline/ib-day'
import { A_TICKER, DAY_ORDERS, order } from './ib-assumed-fixture'
import { REACHED, TP_PRICE, TUE, WED, setup, type Setup } from './ib-after-candles-fixture'

// Tuesday's orders sell the whole holding of 100 at 36.20; Wednesday's orders went out on that sale being uncertain.
const SELL_ALL = [order('sell', 'limit', 'take-profit', TP_PRICE, 100)]
const WED_ORDERS = [order('buy', 'loc', 'main', 310_000n, 12)]
const HEAD = 'Tq  TQQQ — New price data for an earlier day shows the cycle may be finished: an assumed take-profit sold the last shares. The orders sent for 2026-12-09 were made before that and belong to the cycle that looks finished: if the take-profit did fill, cancel them at your broker. Settle the assumed days on the run page to start the next cycle; if the take-profit did not fill, use "Edit and book" there.'

async function waiting() {
  const t = await setup({ tuesday: SELL_ALL })
  await t.sentAt(WED, '04:30', WED_ORDERS)
  t.candle(TUE, '17:30', 'post', REACHED) // the candle that arrives late: the sale of the whole holding is reached
  const marked = () => t.f.repos.ibDayNoticeRepo.has(t.runId, WED, 'settle-waiting')
  return { ...t, marked }
}

const MON = '2026-12-07'
const unsettled = async (t: Setup) => (await unsettledWithSent((await t.f.repos.ibRunRepo.get(t.runId))!, { repos: t.f.repos, now: nyNowOf(t.deps) })) !== null
const marked = (t: Setup) => t.f.repos.ibDayNoticeRepo.has(t.runId, WED, 'settle-waiting')

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

describe('the owner is told once that the orders at the broker belong to a cycle that looks finished', () => {
  test('the plan waits to be settled: no orders are sent, the waiting message goes once with its button and is marked', async () => {
    const t = await waiting()
    expect(await t.step()).toBe(1)
    expect(t.rows()).toEqual([['morning', TUE], ['morning', WED]])
    expect(t.messages).toHaveLength(1)
    const [message] = t.messages
    expect(message!.chatId).toBe('c1')
    expect(message!.text.split('\n')[0]).toBe(HEAD)
    expect(message!.text).not.toContain('No orders today')
    expect(message!.text).not.toContain('No orders yet today')
    expect(message!.text).not.toContain('Infinite Buying orders for')

    // what follows the head is what the 07:00 pass's message has after its own head, which is unchanged
    const plan = (await unsettledWithSent((await t.f.repos.ibRunRepo.get(t.runId))!, { repos: t.f.repos, now: nyNowOf(t.deps) }))!
    const pass = waitingNotice({ runId: t.runId, name: 'Tq', ticker: 'TQQQ', date: WED }, plan, t.deps)
    if (typeof pass === 'string') throw new Error('the 07:00 message is a notice with buttons')
    const passLines = pass.send.join('\n').split('\n')
    expect(passLines[0]).toBe(renderIbSkipped({ runId: t.runId, name: 'Tq', ticker: 'TQQQ', date: WED, reason: 'unsettled' }, 'en'))
    expect(message!.text.split('\n').slice(1)).toEqual(passLines.slice(1))
    expect(message!.extra).toEqual(pass.extra)
    expect(message!.extra).toEqual({ reply_markup: { inline_keyboard: [[{ text: 'Filled as assumed', callback_data: `ib:f:${t.runId}:${TUE}` }]] } })
    expect(t.f.notifications.map((n) => [n.runId, n.chatId])).toEqual([[t.runId, 'c1']])
    expect(await t.marked()).toBe(true)

    expect(await t.step()).toBe(0)
    expect(t.messages).toHaveLength(1)
  })

  test('a broadcast that recorded nothing leaves no mark, and the next run tells it', async () => {
    const t = await waiting()
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    expect(await t.step()).toBe(0)
    expect(await t.marked()).toBe(false)
    t.f.repos.notificationRepo.insert = insert
    expect(await t.step()).toBe(1)
    expect(await t.marked()).toBe(true)
  })

  test('a day already told, a plan that waits with no orders sent for the day, and the day\'s own orders sent are not told', async () => {
    const told = await waiting()
    await told.f.repos.ibDayNoticeRepo.put(told.runId, WED, 'settle-waiting')
    expect(await told.step()).toBe(0)
    expect(told.messages).toEqual([])

    // nothing was sent for the order day: nothing was sent that is out at the broker
    const none = await setup({ tuesday: SELL_ALL })
    none.candle(TUE, '17:30', 'post', REACHED)
    expect(await none.step()).toBe(0)
    expect(none.messages).toEqual([])
    expect(await none.f.repos.ibDayNoticeRepo.has(none.runId, WED, 'settle-waiting')).toBe(false)

    // before the candle arrives the plan is not waiting
    const early = await setup({ tuesday: SELL_ALL })
    await early.sendMorning()
    expect(await early.step()).toBe(0)
    expect(early.messages).toEqual([])
    expect(await early.f.repos.ibDayNoticeRepo.has(early.runId, WED, 'settle-waiting')).toBe(false)
  })

  test('a mark of another day or kind does not stop it; a paused run and a run after 16:00 are not told', async () => {
    const t = await waiting()
    await t.f.repos.ibDayNoticeRepo.put(t.runId, TUE, 'settle-waiting')
    await t.f.repos.ibDayNoticeRepo.put(t.runId, WED, 'take-profit')
    t.at('16:33')
    expect(await t.step()).toBe(0)
    t.at('10:33')
    await t.f.repos.ibRunRepo.updateStatus(t.runId, 'paused', null)
    expect(await t.step()).toBe(0)
    await t.f.repos.ibRunRepo.updateStatus(t.runId, 'active', null)
    expect(await t.step()).toBe(1)
    expect(t.messages).toHaveLength(1)
  })
})

// The message says that new price data for an earlier day moved the cycle's end: it is told only when a gained day carries the sale.
describe('the waiting message is told only when a gained day caused the wait', () => {
  test('a wait that rests on an unanswered recorded split is not told, whatever day gained candles that changed nothing', async () => {
    const t = await setup({ tuesday: [order('buy', 'loc', 'main', 100_000n, 1)] }) // nothing fills on Tuesday
    await t.fill('sell', 99, 350_000n, '2026-12-02') // one share is left
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    // a reverse split recorded for today that nobody answered takes the last share: the cycle looks ended
    await t.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: WED, numerator: 1, denominator: 2 }, [])
    t.candle(TUE, '17:30', 'post', TP_PRICE - 1n) // reaches nothing
    expect(await unsettled(t)).toBe(true)
    expect(await t.step()).toBe(0)
    expect(t.messages).toEqual([])
    expect(await marked(t)).toBe(false)
  })

  test('a wait that an assumed day outside the gained dates caused is not told', async () => {
    const t = await setup({ tuesday: SELL_ALL })
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    t.candle(TUE, '17:30', 'post', REACHED)
    expect(await unsettled(t)).toBe(true)
    expect(await t.step({ [A_TICKER]: [MON] })).toBe(0)
    expect(t.messages).toEqual([])
    expect(await marked(t)).toBe(false)
    // the same wait with its day gained is told
    expect(await t.step({ [A_TICKER]: [MON, TUE] })).toBe(1)
    expect(await marked(t)).toBe(true)
  })

  test('a gained day whose sale is seen only in the day\'s high, not in a candle, is not told', async () => {
    const t = await setup({ tuesday: SELL_ALL })
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    await t.close(TUE, 310_200n, REACHED)
    expect(await unsettled(t)).toBe(true)
    expect(await t.step()).toBe(0)
    expect(t.messages).toEqual([])
    expect(await marked(t)).toBe(false)
  })

  test('a job run taken over while it served a run does not tell: the check is made again right before the message', async () => {
    const t = await setup({ tuesday: SELL_ALL })
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    t.candle(TUE, '17:30', 'post', REACHED)
    let checks = 0
    expect(await t.step(undefined, () => checks++ < 1)).toBe(0) // current before the run, no longer before the message
    expect(checks).toBe(2)
    expect(t.messages).toEqual([])
    expect(await marked(t)).toBe(false)
    expect(await t.step()).toBe(1)
  })
})
