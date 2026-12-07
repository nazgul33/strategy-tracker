import { describe, test, expect, spyOn } from 'bun:test'
import { createRun, json } from './http-fakes'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { WED_AM, assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'

const NOT_FOUND = { status: 404, body: { error: 'not found' } }
const CHATS = ['42', '43']
const ZEROS = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null, resent: false, delivered: false }

/** 100 shares booked; Monday's close of $30.00 fills the main buy and the average buy of 12 (assumed); Tuesday fills nothing. Wednesday's plan is final. */
async function twoBuys(over: Parameters<typeof assumedHttp>[1] = { allowedChatIds: CHATS }) {
  const s = await assumedHttp(WED_AM, over)
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 300_000n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
  return { ...s, all: `/api/ib/runs/${s.runId}/pending/confirm-all` }
}

const sentOrders = async (s: AssumedHttp) => (await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent

describe('POST /api/ib/runs/:id/pending/confirm-all', () => {
  test('with nothing to book it answers zeros and sends nothing, even when the orders differ from the ones sent', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    // A fill typed since changes Wednesday's plan: a resend would now send orders. Confirm all books nothing, so it sends none.
    expect((await s.addFill({ side: 'buy', shares: 5, price: '31', fee: '0', filledOn: A_NEXT })).status).toBe(201)
    expect((await s.detail()).sent).toBe('differs')
    const sentBefore = s.f.sent.length
    const logsBefore = s.f.ib.logs.length
    const before = s.stored()
    expect(await s.req('POST', s.all)).toEqual({ status: 200, body: ZEROS })
    // Rows that are left out are not booked and send nothing either.
    await s.pending({ side: 'sell', shares: 3, price: 315_000n })
    await s.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n, dupPrice: 300_000n }, false)
    await s.pending({ shares: 5, price: 320_000n, dateRead: false }, false)
    expect(await s.req('POST', s.all)).toEqual({ status: 200, body: { ...ZEROS, skippedLabel: 1, skippedDuplicates: 1, skippedUndated: 1 } })
    expect(s.stored()).toEqual(before)
    expect(s.f.sent).toHaveLength(sentBefore)
    expect(s.f.ib.logs).toHaveLength(logsBefore)
  })

  test('books the rows and answers the result with resent', async () => {
    const s = await twoBuys()
    const main = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const average = await s.pending({ shares: 12, price: 299_000n, orderPrice: 305_500n }, false)
    const res = await s.req('POST', s.all)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ confirmed: 2, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0 })
    expect(typeof res.body.resent).toBe('boolean')
    expect(Object.keys(res.body).sort()).toEqual(['confirmed', 'cycleEndBlocked', 'cycleEnds', 'delivered', 'refused', 'resent', 'skippedClosedCycle', 'skippedDuplicates', 'skippedLabel', 'skippedSettledByHand', 'skippedUndated'])
    for (const id of [main, average]) expect((await s.f.repos.ibPendingRepo.get(s.runId, id))!.status).toBe('confirmed')
    expect(s.f.ib.fills.filter((f) => f.source === 'capture').map((f) => [f.orderKind, f.orderPrice])).toEqual([['main', 314_000n], ['average', 305_500n]])
    expect(s.f.captureImages).toHaveLength(0)
    expect(s.marks()).toEqual([])
  })

  test('the orders are resent once after the last row', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    const sentBefore = s.f.sent.length
    const logsBefore = s.f.ib.logs.filter((l) => l.kind === 'resend').length
    // Both buys are booked at $29.90 instead of the assumed close of $30.00: Wednesday's plan is not the one sent.
    await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    await s.pending({ shares: 12, price: 299_000n, orderPrice: 305_500n }, false)
    const res = await s.req('POST', s.all)
    expect(res).toMatchObject({ status: 200, body: { confirmed: 2, resent: true } })
    expect(s.f.sent.length).toBe(sentBefore + CHATS.length)
    expect(s.f.ib.logs.filter((l) => l.kind === 'resend')).toHaveLength(logsBefore + 1)
    for (const m of s.f.sent.slice(sentBefore)) expect(m.text.split('\n')[1]).toBe('These replace the orders sent earlier today.')
  })

  test('resent is false when the rows booked did not change the orders; nothing is sent', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    const sentBefore = s.f.sent.length
    // Exactly what was assumed for Monday: the two buys at the close, with the fee of the cycle's rate.
    await s.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n, fee: 25 })
    await s.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n, fee: 25 }, false)
    expect(await s.req('POST', s.all)).toMatchObject({ status: 200, body: { confirmed: 2, resent: false } })
    expect(s.f.sent).toHaveLength(sentBefore)
  })

  test('a refused row is listed with its code, the rest is booked and the orders go out for it', async () => {
    const s = await twoBuys()
    expect(await sentOrders(s)).toBe(true)
    const sentBefore = s.f.sent.length
    await s.sent('2026-12-10', DAY_ORDERS)
    await s.close('2026-12-10', 300_000n)
    const future = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n, filledOn: '2026-12-10' })
    const ok = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n }, false)
    const res = await s.req('POST', s.all)
    expect(res).toMatchObject({ status: 200, body: { confirmed: 1, refused: [{ id: future, error: 'fill-date-in-future' }], resent: true } })
    expect((await s.f.repos.ibPendingRepo.get(s.runId, ok))!.status).toBe('confirmed')
    expect((await s.f.repos.ibPendingRepo.get(s.runId, future))!.status).toBe('pending')
    expect(s.f.sent.length).toBe(sentBefore + CHATS.length)
  })

  test('a send that throws does not fail the confirm all', async () => {
    const s = await twoBuys({ allowedChatIds: CHATS, send: async () => { throw new Error('telegram is down') } })
    const id = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await s.req('POST', s.all)).toMatchObject({ status: 200, body: { confirmed: 1 } })
    } finally {
      errors.mockRestore()
    }
    expect((await s.f.repos.ibPendingRepo.get(s.runId, id))!.status).toBe('confirmed')
  })
})

describe('scoping and authentication', () => {
  test('another strategy\'s run, a malformed id and an unknown run answer 404; another run\'s rows are not booked', async () => {
    const s = await twoBuys()
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    const vr = (await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'SOXL', cashCents: 1_000_000 })).body.id as number
    for (const rid of [mr, vr, 'abc', 999_999]) expect(await s.req('POST', `/api/ib/runs/${rid}/pending/confirm-all`)).toEqual(NOT_FOUND)
    const other = (await s.req('POST', '/api/ib/runs', { name: 'other', ticker: 'SOXL', poolCents: 200_000 })).body.id as number
    const [foreign] = await s.f.repos.ibPendingRepo.insertMany([{ runId: other, captureId: 9, side: 'buy', shares: 1, price: 10_000n, fee: 0, filledOn: A_DAY, dateRead: true, dupPrice: null, orderPrice: null }])
    expect((await s.req('POST', s.all)).body).toMatchObject(ZEROS)
    expect((await s.f.repos.ibPendingRepo.get(other, foreign!))!.status).toBe('pending')
  })

  test('no token answers 401', async () => {
    const s = await twoBuys()
    expect((await s.app.request(s.all, { method: 'POST', headers: json })).status).toBe(401)
  })
})
