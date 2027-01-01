import { describe, expect, it, spyOn } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS, assumedOf, order } from './ib-assumed-fixture'
import { WED_AM, assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'
import { fixSent } from './ib-plan-fixture'

/** Tuesday 2026-12-08, 10:00 New York. */
const TUE_AM = '2026-12-08T15:00:00Z'
const CHATS = ['42', '43']

/**
 * Tuesday 2026-12-08. The run holds 10 shares, and both sells sent on Monday are assumed filled, so the cycle looks ended and waits: the 04:30
 * job skipped the day, and its reference price is stored.
 */
async function soldOutOnMonday(over: Parameters<typeof assumedHttp>[1] = { allowedChatIds: CHATS }) {
  const s = await assumedHttp(TUE_AM, over)
  await s.fill('buy', 10, 300_000n, A_START)
  await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
  await s.close(A_DAY, 345_000n, 350_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 340_000n, source: 'premarket' })
  await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: A_NEXT, kind: 'skipped', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
  return s
}

const logRows = (s: AssumedHttp) => s.f.ib.logs.map((l) => [l.kind, l.tradeDate])

/** 100 shares booked; Monday and Tuesday are assumed (Monday's buy of 12 filled); the plan of Wednesday is final. */
async function threeDays() {
  const s = await assumedHttp(WED_AM, { allowedChatIds: CHATS })
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
  return s
}

const CHANGED = 'no longer match the books'

describe('IB settles on the web: first orders of a skipped day, else the plain notice', () => {
  it('a waiting run settled through POST /assumed: the first orders of cycle 2 are fixed and sent to every allowed chat, and the day is assumed next morning', async () => {
    const s = await soldOutOnMonday()
    expect(await s.flags('2026-12-08')).toEqual([[A_DAY, null]])
    const res = await acceptEnd((a) => s.settle(A_DAY, a))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 2 }], left: [], orders: 'sent' })
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(logRows(s)).toEqual([['morning', A_DAY], ['skipped', A_NEXT], ['morning', A_NEXT]])
    const row = s.f.ib.logs.at(-1)!
    expect(JSON.parse(row.stateJson)).toMatchObject({ cycleSeq: 2, kind: 'first-buy' })
    const orders = JSON.parse(row.ordersJson)
    expect(orders.length).toBeGreaterThan(0)
    // The same text to each chat, recorded once for each.
    expect(s.f.sent.map((m) => m.chatId)).toEqual(CHATS)
    expect(s.f.sent[0]!.text).toContain('Infinite Buying orders for 2026-12-08 (cycle 2)')
    expect(s.f.sent[1]!.text).toBe(s.f.sent[0]!.text)
    // Nothing had been sent for that day: these are its first orders, fixed in the two parts, and nothing is replaced.
    expect(s.f.ib.plans.filter((p) => p.tradeDate === A_NEXT).map((p) => p.cycleSeq)).toEqual([2, 2])
    expect(s.f.sent[0]!.text).not.toContain('replace')
    expect(s.f.notifications.map((n) => [n.runId, n.chatId, n.text])).toEqual(CHATS.map((c) => [s.runId, c, s.f.sent[0]!.text]))

    // The next morning the day the orders were sent for is an assumed day: its close fills the first buy.
    await s.close(A_NEXT, 300_000n)
    s.setNow(WED_AM)
    const day = assumedOf(await s.partsAt('2026-12-09')).days.find((d) => d.date === A_NEXT)!
    expect(day.flag).toBeNull()
    expect(day.fills.length).toBeGreaterThan(0)
    expect((await s.books()).shares).toBe(day.fills.reduce((n, f) => n + f.shares, 0))
  })

  it('a settle that changes the orders sent today sends the plain notice once, on a press and on an edit, and never the orders again', async () => {
    const s = await threeDays()
    await fixSent(s.f.repos, s.runId, '2026-12-09')
    const plans = structuredClone(s.f.ib.plans)
    // Monday is booked with another fill than the one assumed: the plan of Wednesday is not the one sent.
    const res = await s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])
    expect(res).toMatchObject({ status: 201, body: { orders: 'differ' } })
    expect(s.f.sent.map((m) => [m.chatId, m.text.includes(CHANGED)])).toEqual(CHATS.map((c) => [c, true]))
    expect((await s.settle(A_NEXT)).body.orders).toBe('differ')
    expect(s.f.sent).toHaveLength(CHATS.length)
    expect(s.f.ib.logs.filter((l) => l.kind === 'resend')).toEqual([])
    expect(s.f.ib.logs.filter((l) => l.kind === 'changed')).toHaveLength(1)
    expect(s.f.ib.plans).toEqual(plans)
  })

  it('PUT /assumed/:date sends the first orders too', async () => {
    const s = await soldOutOnMonday()
    const res = await acceptEnd((a) => s.settleByHand(A_DAY, [
      { side: 'sell', shares: 7, price: '34', fee: '0', orderKind: 'take-profit' }, { side: 'sell', shares: 3, price: '34.5', fee: '0', orderKind: 'quarter' },
    ], a))
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ orders: 'sent' })
    expect(res.body.ids).toHaveLength(2)
    expect(logRows(s)).toEqual([['morning', A_DAY], ['skipped', A_NEXT], ['morning', A_NEXT]])
    expect(s.f.sent.map((m) => m.chatId)).toEqual(CHATS)
  })

  it('a settle that changes nothing sends nothing: orders is null and no row is written', async () => {
    const s = await threeDays()
    await fixSent(s.f.repos, s.runId, '2026-12-09')
    const sentBefore = s.f.sent.length
    const logsBefore = s.f.ib.logs.length
    const res = await s.settle(A_NEXT)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 1 }, { date: A_NEXT, fills: 0 }], orders: null })
    expect(s.f.sent).toHaveLength(sentBefore)
    expect(s.f.ib.logs).toHaveLength(logsBefore)
    expect(s.f.notifications).toHaveLength(sentBefore)
  })

  it('a press that settles no day sends nothing', async () => {
    const s = await threeDays()
    const res = await s.settle('2026-11-01')
    expect(res).toMatchObject({ status: 200, body: { days: [], left: [], fillIds: [], orders: null } })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs.filter((l) => l.kind === 'morning')).toHaveLength(2)
  })

  it('a send that fails for one chat: the first orders are logged and recorded, so orders is sent', async () => {
    const s = await soldOutOnMonday({ allowedChatIds: CHATS, send: async (chatId) => { if (chatId === CHATS[0]) throw new Error('telegram is down') } })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await acceptEnd((a) => s.settle(A_DAY, a))
      expect(res).toMatchObject({ status: 200, body: { orders: 'sent' } })
    } finally {
      errors.mockRestore()
    }
    expect(logRows(s)).toEqual([['morning', A_DAY], ['skipped', A_NEXT], ['morning', A_NEXT]])
    expect(s.f.notifications.map((n) => n.chatId)).toEqual(CHATS)
  })
})
