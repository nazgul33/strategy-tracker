import { describe, expect, spyOn, test } from 'bun:test'
import { json } from './http-fakes'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { WED_AM, assumedHttp } from './ib-assumed-http-fixture'
import { foreignPending } from './ib-pending-confirm-fixture'
import { press } from './ib-press-http-fixture'

const CHATS = ['42', '43']
const NO_RESEND = { resent: false, delivered: false }

/** 100 shares booked; Monday's close of $30.00 fills the main buy and the average buy of 12 (assumed); Tuesday fills nothing. Wednesday's plan is final. */
async function twoBuys(over: Parameters<typeof assumedHttp>[1] = { allowedChatIds: CHATS }) {
  const s = press(await assumedHttp(WED_AM, over))
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 300_000n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
  return s
}

type Twin = Awaited<ReturnType<typeof twoBuys>>
const sentOrders = async (s: Twin) => (await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent

describe('POST /api/ib/runs/:id/pending/confirm-checked books screenshot rows', () => {
  test('with nothing to book it answers no days and sends nothing, even when the orders differ from the ones sent', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    // A fill typed since changes Wednesday's plan: a resend would now send orders. The press books nothing, so it sends none.
    expect((await s.addFill({ side: 'buy', shares: 5, price: '31', fee: '0', filledOn: A_NEXT })).status).toBe(201)
    expect((await s.detail()).sent).toBe('differs')
    const sentBefore = s.f.sent.length
    const logsBefore = s.f.ib.logs.length
    const before = s.stored()
    expect(await s.req('POST', s.url, { groups: [] })).toEqual({ status: 200, body: { days: [], ask: null, ...NO_RESEND } })
    // Rows that are not ticked are not booked and send nothing either.
    await s.pending({ side: 'sell', shares: 3, price: 315_000n })
    await s.pending({ shares: 5, price: 320_000n, dateRead: false }, false)
    expect((await s.post({ [A_DAY]: {}, [A_NEXT]: {} })).body).toMatchObject({ resent: false })
    expect(s.stored()).toEqual(before)
    expect(s.f.sent).toHaveLength(sentBefore)
    expect(s.f.ib.logs).toHaveLength(logsBefore)
  })

  test('books the ticked rows and answers the day with resent', async () => {
    const s = await twoBuys()
    const main = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const average = await s.pending({ shares: 12, price: 299_000n, orderPrice: 305_500n }, false)
    const res = await s.postAll()
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ day: A_DAY, status: 'done', booked: 2, refused: [] }], ask: null })
    expect(typeof res.body.resent).toBe('boolean')
    expect(Object.keys(res.body).sort()).toEqual(['ask', 'days', 'delivered', 'resent'])
    for (const id of [main, average]) expect((await s.f.repos.ibPendingRepo.get(s.runId, id))!.status).toBe('confirmed')
    expect(s.f.ib.fills.filter((f) => f.source === 'capture').map((f) => [f.orderKind, f.orderPrice])).toEqual([['main', 314_000n], ['average', 305_500n]])
    expect(s.f.captureImages).toHaveLength(0)
    expect(s.marks()).toEqual([])
  })

  test('the orders are resent once after the last day', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    const sentBefore = s.f.sent.length
    const logsBefore = s.resends()
    // Both buys are booked at $29.90 instead of the assumed close of $30.00: Wednesday's plan is not the one sent.
    await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    await s.pending({ shares: 12, price: 299_000n, orderPrice: 305_500n }, false)
    const res = await s.postAll()
    expect(res).toMatchObject({ status: 200, body: { resent: true, delivered: true } })
    expect(s.f.sent.length).toBe(sentBefore + CHATS.length)
    expect(s.resends()).toBe(logsBefore + 1)
    for (const m of s.f.sent.slice(sentBefore)) expect(m.text.split('\n')[1]).toBe('These replace the orders sent earlier today.')
  })

  test('resent is false when the rows booked did not change the orders; nothing is sent', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    const sentBefore = s.f.sent.length
    // Exactly what was assumed for Monday: the two buys at the close, with the fee of the cycle's rate.
    await s.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n, fee: 25 })
    await s.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n, fee: 25 }, false)
    expect(await s.postAll()).toMatchObject({ status: 200, body: { days: [{ booked: 2 }], resent: false } })
    expect(s.f.sent).toHaveLength(sentBefore)
  })

  test('a day that is refused after a day that booked: the orders go out for the first day, the refused rows wait', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    const sentBefore = s.f.sent.length
    const ok = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const zero = await s.pending({ shares: 12, price: 0n, orderPrice: 314_000n, filledOn: A_NEXT }, false)
    const res = await s.postAll()
    expect(res.body.days.map((d: { day: string; status: string }) => [d.day, d.status])).toEqual([[A_DAY, 'done'], [A_NEXT, 'refused']])
    expect(res.body.days[1].refused).toEqual([{ key: `L${zero}`, error: 'invalid-price' }])
    expect(res.body.resent).toBe(true)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, ok))!.status).toBe('confirmed')
    expect((await s.f.repos.ibPendingRepo.get(s.runId, zero))!.status).toBe('pending')
    expect(s.f.sent.length).toBe(sentBefore + CHATS.length)
  })

  test('a send that throws does not fail the press', async () => {
    const s = await twoBuys({ allowedChatIds: CHATS, send: async () => { throw new Error('telegram is down') } })
    const id = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await s.postAll()).toMatchObject({ status: 200, body: { days: [{ booked: 1 }], resent: true, delivered: false } })
    } finally {
      errors.mockRestore()
    }
    expect((await s.f.repos.ibPendingRepo.get(s.runId, id))!.status).toBe('confirmed')
  })
})

describe('after an error that is not a refusal', () => {
  test('a repository that throws on the second day: the first day stays booked, the orders are sent once, the answer is 500', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    // Both days are booked at $29.90 instead of the assumed close of $30.00: Wednesday's plan is not the one sent.
    const first = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const second = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n, filledOn: A_NEXT }, false)
    const writeDay = s.f.repos.ibPendingRepo.writeDay
    let calls = 0
    s.f.repos.ibPendingRepo.writeDay = async (...a) => {
      if (++calls === 2) throw new Error('the database went away')
      return writeDay(...a)
    }
    const sentBefore = s.f.sent.length
    const resendsBefore = s.resends()
    const body = await s.bodyFor({ [A_DAY]: { take: [`L${first}`] }, [A_NEXT]: { take: [`L${second}`] } })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await s.req('POST', s.url, body)).status).toBe(500)
    } finally {
      errors.mockRestore()
    }
    expect(calls).toBe(2)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, first))!.status).toBe('confirmed')
    expect((await s.f.repos.ibPendingRepo.get(s.runId, second))!.status).toBe('pending')
    expect(s.f.ib.fills.filter((f) => f.source === 'capture').map((f) => f.filledOn)).toEqual([A_DAY])
    expect(s.resends()).toBe(resendsBefore + 1)
    expect(s.f.sent.length).toBe(sentBefore + CHATS.length)
    for (const m of s.f.sent.slice(sentBefore)) expect(m.text.split('\n')[1]).toBe('These replace the orders sent earlier today.')
  })

  test('an error before any day is booked sends nothing', async () => {
    const s = await twoBuys()
    const id = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const body = await s.bodyFor({ [A_DAY]: { take: [`L${id}`] } })
    s.f.repos.ibPendingRepo.writeDay = async () => { throw new Error('the database went away') }
    const sentBefore = s.f.sent.length
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await s.req('POST', s.url, body)).status).toBe(500)
    } finally {
      errors.mockRestore()
    }
    expect(s.f.sent).toHaveLength(sentBefore)
  })
})

describe('scoping and authentication', () => {
  test('another run\'s rows are not booked', async () => {
    const s = await twoBuys()
    const other = (await s.req('POST', '/api/ib/runs', { name: 'other', ticker: 'SOXL', poolCents: 200_000 })).body.id as number
    const [foreign] = await s.f.repos.ibPendingRepo.insertMany([foreignPending(other, A_DAY)])
    expect((await s.postAll()).body).toMatchObject({ days: [], ask: null })
    expect((await s.f.repos.ibPendingRepo.get(other, foreign!))!.status).toBe('pending')
  })

  test('no token answers 401', async () => {
    const s = await twoBuys()
    expect((await s.app.request(s.url, { method: 'POST', headers: json })).status).toBe(401)
  })
})
