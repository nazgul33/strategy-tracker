import { describe, expect, test } from 'bun:test'
import { prevTradingDay } from '@st/calendar'
import { buildIbCycleEndKeyboard } from '@st/telegram'
import { renderIbCycleEnds } from '@st/telegram/ib'
import { nyNowOf } from '../src/domain/ib/order-day'
import { makeIbActions } from '../src/wire/ib-actions'
import { TUE_0415, TUE_AM, confirmDataOf, fillsSetup, logged, threeDays, type FillsSetup } from './ib-actions-fixture'
import { A_DAY, A_NEXT, A_START, A_TICKER, order } from './ib-assumed-fixture'
import { FRI, WED, sellAtClose } from './ib-assumed-http-fixture'
import { IB_PREV, IB_TODAY, addIbRun } from './ib-day-fixture'
import { fixSent } from './ib-plan-fixture'

const BOOKED_THREE = 'Tq  TQQQ — Booked as assumed: 2026-12-04 (1 fill), 2026-12-07 (2 fills), 2026-12-08 (nothing filled).'
const SOLD_OUT = 'Tq  TQQQ — Booked as assumed: 2026-12-07 (2 fills).'
const fillsButton = (runId: number, through: string) => [{ text: 'Filled as assumed', callback_data: `ib:f:${runId}:${through}` }]

/** The warning a press of `through` gets when it sells the run out on Monday: the day booked with its two assumed fills, under Confirm and Cancel. */
function sellOutWarning(runId: number, through: string, token: string) {
  const text = renderIbCycleEnds({
    name: 'Tq', ticker: 'TQQQ', seq: 1, endsOn: A_NEXT,
    book: [{ date: A_DAY, fills: [{ side: 'sell', kind: 'take-profit', shares: 7, price: 340_000n }, { side: 'sell', kind: 'quarter', shares: 3, price: 345_000n }] }],
  }, 'en')
  const labels = { confirm: 'Confirm', cancel: 'Cancel' }
  return { text, extra: { reply_markup: buildIbCycleEndKeyboard(runId, `ib:fc:${runId}:${through}:${token}`, labels) } }
}

/** The token on the Confirm data of the first message sent: the warning's. */
const tokenOf = (s: FillsSetup): string => confirmDataOf(s.messages[0]!).split(':')[4]!

/**
 * Tuesday 2026-12-08. The run holds 10 shares, and both sells sent on Monday are assumed filled, so the cycle looks ended and waits: the
 * 04:30 job skipped the day. The provider also reports a 2-for-1 split for Tuesday; Monday's close is stored on the new basis ($17.25,
 * traded at $34.50 with a high of $35.00).
 */
async function soldOutOnMonday(at: string, o: { ref?: boolean; chats?: string[] } = {}) {
  const s = await fillsSetup({ at, chats: o.chats })
  await s.fill('buy', 10, 300_000n, A_START)
  await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
  await s.close(A_DAY, 172_500n, 175_000n)
  await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: A_NEXT, numerator: 2, denominator: 1 }, [])
  if (o.ref !== false) await s.ref(A_NEXT, 172_000n)
  await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: A_NEXT, kind: 'skipped', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
  return s
}

/**
 * Tuesday 2026-12-08, with Tuesday's orders final and never sent. Twenty days are assumed, each with a buy of 1 the close filled and a
 * take-profit the high did not reach: the orders message explains the newest five and sums up the rest.
 */
async function twentyDays(chats: string[]) {
  const days: string[] = []
  for (let d = IB_PREV; days.length < 20; d = prevTradingDay(d)) days.unshift(d)
  const s = await fillsSetup({ at: TUE_AM, chats, create: (f) => addIbRun(f, 'TQQQ', 'Tq', days[0]!) })
  for (const day of days) {
    await s.sent(day, [order('buy', 'loc', 'main', 110_000n, 1), order('sell', 'limit', 'take-profit', 200_000n, 1)])
    await s.close(day, 105_000n, 106_000n)
  }
  await s.ref(IB_TODAY, 105_000n)
  await skipped(s, IB_TODAY)
  return { s, days }
}

/** The row of a morning that skipped `day`: a settle that unblocks it sends its first orders. */
const skipped = (s: FillsSetup, day: string) =>
  s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: day, kind: 'skipped', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })

/** The order day's plan fixed and logged as sent, as the 04:30 job does. */
async function sendPlan(s: FillsSetup): Promise<void> {
  const { today: day, time } = nyNowOf(s.deps)
  await fixSent(s.f.repos, s.runId, day, time)
}

describe('onIbAction: the orders after "Filled as assumed"', () => {
  test('after a settle that ends a cycle, the new cycle\'s first orders are fixed and sent with their buttons', async () => {
    const s = await soldOutOnMonday(TUE_AM, { chats: ['c9'] })
    expect(s.f.ib.cycles).toHaveLength(1)
    // The first press only warns: one message with Confirm and Cancel, and nothing is booked or sent.
    const stored = s.stored()
    expect(await logged(() => s.press(A_DAY, 'c9'))).toEqual([])
    expect(s.messages).toEqual([{ chatId: 'c9', ...sellOutWarning(s.runId, A_DAY, tokenOf(s)) }])
    expect(s.stored()).toEqual(stored)
    expect(await logged(() => s.confirm(A_DAY, 'c9'))).toEqual([])
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: A_NEXT })
    // The warning first, then the reply, then the orders.
    expect(s.messages).toHaveLength(3)
    expect(s.messages[1]).toEqual({ chatId: 'c9', text: SOLD_OUT })
    const lines = s.messages[2]!.text.split('\n')
    expect(lines.slice(0, 4)).toEqual([
      'Tq  TQQQ — Infinite Buying orders for 2026-12-08 (cycle 2)',
      'The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer; the run holds no shares.',
      'Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.',
      'Mode: first buy',
    ])
    expect(s.messages[2]).toMatchObject({ chatId: 'c9', extra: { reply_markup: { inline_keyboard: [[{ text: 'Split as assumed', callback_data: `ib:s:${s.runId}:${A_NEXT}` }]] } } })

    expect(s.logRows()).toEqual([['morning', A_DAY], ['skipped', A_NEXT], ['morning', A_NEXT]])
    const row = s.f.ib.logs.at(-1)!
    expect(JSON.parse(row.stateJson)).toMatchObject({ cycleSeq: 2, kind: 'first-buy', ref: { price: '172000', source: 'premarket' } })
    expect(JSON.parse(row.ordersJson).length).toBeGreaterThan(0)
    // The orders are a notice of the run, recorded for the chat they went to; the warning and the reply are not.
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, chatId: 'c9', text: s.messages[2]!.text })

    // A second press finds nothing to book and sends no orders again.
    await s.press(A_DAY, 'c9')
    expect(s.texts().slice(3)).toEqual([`Tq  TQQQ — Nothing is left to book as assumed up to ${A_DAY}.`])
    expect(s.f.ib.logs).toHaveLength(3)
  })

  test('before 04:30 (no reference price stored for the order day) no orders are sent', async () => {
    const s = await soldOutOnMonday(TUE_0415, { ref: false })
    await s.press(A_DAY)
    expect(s.messages).toEqual([{ chatId: 'c1', ...sellOutWarning(s.runId, A_DAY, tokenOf(s)) }])
    await s.confirm(A_DAY)
    // The cycle ended and the next one is open, but its orders are not final before the job stores the day's reference price.
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.messages.slice(1)).toEqual([{ chatId: 'c1', text: SOLD_OUT }])
    expect(s.logRows()).toEqual([['morning', A_DAY], ['skipped', A_NEXT]])
    expect(s.f.notifications).toEqual([])
  })

  test('after a settle that changes nothing, no orders are sent', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    await s.ref(WED, 320_000n)
    await sendPlan(s)
    expect(s.logRows()).toEqual([['morning', FRI], ['morning', A_DAY], ['morning', A_NEXT], ['morning', WED]])
    expect(JSON.parse(s.f.ib.logs.at(-1)!.ordersJson).length).toBeGreaterThan(0)
    await s.press(A_NEXT)
    expect(s.f.ib.fills).toHaveLength(4)
    expect(s.messages).toEqual([{ chatId: 'c1', text: BOOKED_THREE }])
    expect(s.f.ib.logs).toHaveLength(4)
    expect(s.f.notifications).toEqual([])
  })

  test('a press that settles nothing sends no orders, even when the day\'s orders were never sent', async () => {
    const s = await fillsSetup()
    await s.hold(100)
    // No close is stored for the Friday: it is flagged, and the press leaves it.
    await s.sent(FRI, sellAtClose(10))
    await s.close(A_NEXT, 320_000n)
    await s.ref(WED, 320_000n)
    await s.press(FRI)
    expect(s.texts()).toEqual([`Tq  TQQQ — Nothing is left to book as assumed up to ${FRI}.\nLeft for you to book on the run page: 2026-12-04.`])
    expect(s.logRows()).toEqual([['morning', FRI]])
    expect(s.f.notifications).toEqual([])
  })

  test('the fresh orders carry their buttons on the last message', async () => {
    const { s, days } = await twentyDays(['c9'])
    // The button of the oldest message: nineteen days stay assumed, and the morning skipped Tuesday.
    await s.press(days[0]!, 'c9')
    expect(s.marks()).toEqual([[days[0], 'assumed']])
    expect(s.messages).toHaveLength(2)
    expect(s.messages[0]).toEqual({ chatId: 'c9', text: `Tq  TQQQ — Booked as assumed: ${days[0]} (1 fill).` })
    expect(s.messages[1]!.text.startsWith(`Tq  TQQQ — Infinite Buying orders for ${IB_TODAY} (cycle 1)`)).toBe(true)
    expect(s.messages.slice(1).map((m) => [m.chatId, m.extra])).toEqual([['c9', { reply_markup: { inline_keyboard: [fillsButton(s.runId, IB_PREV)] } }]])
    const told = s.messages.slice(1).map((m) => m.text).join('\n')
    // The nineteen days left are summed up but for the newest five; the button names the newest of all of them.
    expect(told.split('\n')[1]).toBe(`14 older days also wait to be settled (${days[1]} to ${days[14]}); see the run page.`)
    expect(told.split('\n').filter((l) => l.endsWith('Assumed from the close $10.50:')).map((l) => l.slice(0, 10))).toEqual(days.slice(-5))
    expect(s.logRows().at(-1)).toEqual(['morning', IB_TODAY])
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, chatId: 'c9', text: told })
  })

  test('orders sent today stay as sent: the plain notice goes out, not the orders; the first orders of a new cycle replace nothing', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    await s.ref(WED, 320_000n)
    await sendPlan(s)
    const plans = structuredClone(s.f.ib.plans)
    // A buy booked for the Friday after the morning's orders went out: the orders of today are no longer the ones sent.
    await s.fill('buy', 5, 312_000n, FRI, 'main')
    await s.press(A_NEXT)
    expect(s.messages).toHaveLength(2)
    expect(s.messages[1]!.text).toContain('no longer match the books')
    expect(s.logRows().at(-1)).toEqual(['changed', WED])
    expect(s.f.ib.plans).toEqual(plans)
    // The first orders after a waiting morning (nothing was sent for the day) carry no replace line.
    const after = await soldOutOnMonday(TUE_AM)
    await after.press(A_DAY)
    await after.confirm(A_DAY)
    expect(after.messages[2]!.text).not.toContain('replace')
  })

  test('a failing write of the first orders after a successful settle sends no second reply', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    await s.ref(WED, 320_000n)
    await skipped(s, WED)
    s.f.repos.ibDayPlanRepo.fix = async () => { throw new Error('db down') }
    expect(await logged(() => s.press(A_NEXT))).toEqual([['ib orders after a settle failed:', { runId: s.runId }, 'Error: db down']])
    expect(s.f.ib.fills).toHaveLength(4)
    expect(s.messages).toEqual([{ chatId: 'c1', text: BOOKED_THREE }])
    expect(s.f.notifications).toEqual([])
  })

  test('orders that cannot be sent are logged, and the press does not fail', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    await s.ref(WED, 320_000n)
    await skipped(s, WED)
    const tried: string[] = []
    const actions = makeIbActions({ ...s.deps, send: async (_chatId, text) => { tried.push(text); if (tried.length > 1) throw new Error('telegram down') } })
    expect(await logged(() => actions.onIbAction('c1', `ib:f:${s.runId}:${A_NEXT}`))).toEqual([
      ['notice failed:', 'ib-orders', { runId: s.runId, chatId: 'c1' }, 'Error: telegram down'],
    ])
    expect(tried).toHaveLength(2)
    expect(tried[0]).toBe(BOOKED_THREE)
    // The orders are logged and recorded: the run page and the notice feed have them.
    expect(s.logRows().at(-1)).toEqual(['morning', WED])
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, chatId: 'c1', text: tried[1] })
  })
})

describe('onIbAction: the orders after "Filled as assumed", with two allowed chats', () => {
  test('the reply goes to the chat that pressed; the orders go to both chats, each with the buttons on its last message', async () => {
    const { s, days } = await twentyDays(['c1', 'c2'])
    expect(await logged(() => s.press(days[0]!, 'c2'))).toEqual([])
    expect(s.messages).toHaveLength(3)
    expect(s.messages[0]).toEqual({ chatId: 'c2', text: `Tq  TQQQ — Booked as assumed: ${days[0]} (1 fill).` })
    const keyboard = { reply_markup: { inline_keyboard: [fillsButton(s.runId, IB_PREV)] } }
    expect(s.messages.slice(1).map((m) => [m.chatId, m.extra])).toEqual([['c1', keyboard], ['c2', keyboard]])
    const told = (chatId: string) => s.messages.slice(1).filter((m) => m.chatId === chatId).map((m) => m.text)
    expect(told('c1')[0]!.startsWith(`Tq  TQQQ — Infinite Buying orders for ${IB_TODAY} (cycle 1)`)).toBe(true)
    expect(told('c2')).toEqual(told('c1'))
    // Logged once, and recorded as the morning records its orders: one notice row per allowed chat.
    expect(s.logRows().filter(([kind, day]) => kind === 'morning' && day === IB_TODAY)).toEqual([['morning', IB_TODAY]])
    expect(s.f.notifications.map((n) => [n.runId, n.chatId, n.text])).toEqual([[s.runId, 'c1', told('c1').join('\n')], [s.runId, 'c2', told('c1').join('\n')]])
  })

  test('orders that cannot be sent to one chat still go to the other', async () => {
    const s = await fillsSetup({ chats: ['c1', 'c2'] })
    await threeDays(s)
    await s.ref(WED, 320_000n)
    await skipped(s, WED)
    const delivered: [string, string][] = []
    const actions = makeIbActions({
      ...s.deps,
      send: async (chatId, text) => {
        if (chatId === 'c1') throw new Error('telegram down')
        delivered.push([chatId, text])
      },
    })
    expect(await logged(() => actions.onIbAction('c2', `ib:f:${s.runId}:${A_NEXT}`))).toEqual([
      ['notice failed:', 'ib-orders', { runId: s.runId, chatId: 'c1' }, 'Error: telegram down'],
    ])
    expect(delivered).toHaveLength(2)
    expect(delivered[0]).toEqual(['c2', BOOKED_THREE])
    expect(delivered[1]![0]).toBe('c2')
    expect(delivered[1]![1].startsWith(`Tq  TQQQ — Infinite Buying orders for ${WED} (cycle 1)`)).toBe(true)
    // Both rows are written before anything is sent, so the chat that got nothing still has the notice in the feed.
    expect(s.f.notifications.map((n) => n.chatId)).toEqual(['c1', 'c2'])
    expect(s.logRows().at(-1)).toEqual(['morning', WED])
  })

  test('three presses at once from two chats: one booking, one morning row, one "booked" reply and two "nothing is left" replies', async () => {
    const s = await fillsSetup({ chats: ['c1', 'c2'] })
    await threeDays(s)
    await s.ref(WED, 320_000n)
    await skipped(s, WED)
    expect(await logged(async () => { await Promise.all([s.press(A_NEXT, 'c1'), s.press(A_NEXT, 'c2'), s.press(A_NEXT, 'c1')]) })).toEqual([])
    // The run lock serialises them: the first books, the others find nothing left.
    expect(s.f.ib.fills).toHaveLength(4)
    expect(s.marks()).toEqual([[FRI, 'assumed'], [A_DAY, 'assumed'], [A_NEXT, 'assumed']])
    expect(s.texts().filter((x) => x === BOOKED_THREE)).toHaveLength(1)
    expect(s.texts().filter((x) => x === `Tq  TQQQ — Nothing is left to book as assumed up to ${A_NEXT}.`)).toHaveLength(2)
    // The orders went out once, to each allowed chat, and were logged once.
    const orders = s.messages.filter((m) => m.text.startsWith(`Tq  TQQQ — Infinite Buying orders for ${WED}`))
    expect(orders.map((m) => m.chatId).sort()).toEqual(['c1', 'c2'])
    expect(s.messages).toHaveLength(5)
    expect(s.logRows().filter(([kind, day]) => kind === 'morning' && day === WED)).toEqual([['morning', WED]])
    expect(s.f.notifications).toHaveLength(2)
  })
})
