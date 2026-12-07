import { describe, test, expect, spyOn } from 'bun:test'
import { createRun, json } from './http-fakes'
import { A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { WED_AM, assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'

const NOT_FOUND = { status: 404, body: { error: 'not found' } }
const NOT_PENDING = { status: 409, body: { error: 'ib-not-pending' } }
const CHATS = ['42', '43']
/** A seen for a row the list no longer has (decided, unknown or another run's): the route reads the body first and refuses on the row after. */
const NOT_LISTED = { seen: { label: 'as-expected', kind: 'main', marked: false } }

/** 100 shares booked; Monday and Tuesday are assumed (Monday's main buy of 12 filled); Wednesday's plan is final and stored as a reference price. */
async function threeDays(over: Parameters<typeof assumedHttp>[1] = { allowedChatIds: CHATS }) {
  const s = await assumedHttp(WED_AM, over)
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
  return { ...s, at: (pid: number | string) => `/api/ib/runs/${s.runId}/pending/${pid}/confirm` }
}

const sentOrders = async (s: AssumedHttp) => (await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent

describe('POST /api/ib/runs/:id/pending/:pid/confirm', () => {
  test('201 with the fill id; the fill is a capture fill, the row is confirmed and the screenshot goes', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const res = await s.req('POST', s.at(pid), { seen: await s.seenOf(pid) })
    expect(res.status).toBe(201)
    expect(Object.keys(res.body).sort()).toEqual(['delivered', 'fillId', 'resent'])
    const fill = await s.f.repos.ibFillRepo.get(s.runId, res.body.fillId)
    expect(fill).toMatchObject({ source: 'capture', orderKind: 'main', orderPrice: 314_000n, shares: 12, filledOn: A_DAY })
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('confirmed')
    expect(s.f.captureImages).toHaveLength(0)
    expect(s.marks()).toEqual([])
    expect((await s.req('GET', `/api/ib/runs/${s.runId}/pending`)).body).toEqual([])
  })

  test('a confirm without seen answers 422 invalid-body, the row waits and nothing is sent', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const before = s.stored()
    const sentBefore = s.f.sent.length
    for (const body of [undefined, {}, { keepImage: true }]) {
      expect(await s.req('POST', s.at(pid), body)).toEqual({ status: 422, body: { error: 'invalid-body' } })
    }
    expect(s.stored()).toEqual(before)
    expect(s.f.sent).toHaveLength(sentBefore)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('pending')
    expect(s.f.captureImages).toHaveLength(1)
  })

  test('the confirm settles its day: the books follow the booked fill', async () => {
    const s = await threeDays()
    expect((await s.books()).shares).toBe(112)
    const pid = await s.pending({ shares: 5, price: 310_200n })
    expect((await s.req('POST', s.at(pid), { seen: await s.seenOf(pid) })).status).toBe(201)
    expect((await s.books()).shares).toBe(105)
    expect(await s.flags()).toEqual([[A_NEXT, null]])
  })

  test('resent is true and the orders go out when the confirm changed today\'s orders', async () => {
    const s = await threeDays()
    expect(await sentOrders(s)).toBe(true)
    const sentBefore = s.f.sent.length
    // Monday is booked with 5 shares instead of the 12 assumed: Wednesday's plan is not the one sent.
    const pid = await s.pending({ shares: 5, price: 310_200n, orderPrice: 314_000n })
    const res = await s.req('POST', s.at(pid), { seen: await s.seenOf(pid) })
    expect(res).toMatchObject({ status: 201, body: { resent: true } })
    expect(s.f.sent.length).toBe(sentBefore + CHATS.length)
    expect(s.f.ib.logs.filter((l) => l.kind === 'resend')).toHaveLength(2)
    for (const m of s.f.sent.slice(sentBefore)) expect(m.text.split('\n')[1]).toBe('These replace the orders sent earlier today.')
  })

  test('resent is false and nothing is sent when the confirm did not change them', async () => {
    const s = await threeDays()
    expect(await sentOrders(s)).toBe(true)
    const sentBefore = s.f.sent.length
    const logsBefore = s.f.ib.logs.length
    // Exactly what was assumed for Monday.
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, fee: 26 })
    const res = await s.req('POST', s.at(pid), { seen: await s.seenOf(pid) })
    expect(res).toMatchObject({ status: 201, body: { resent: false } })
    expect(s.f.sent).toHaveLength(sentBefore)
    expect(s.f.ib.logs).toHaveLength(logsBefore)
  })

  test('a send that throws does not fail the confirm', async () => {
    const s = await threeDays({ allowedChatIds: CHATS, send: async () => { throw new Error('telegram is down') } })
    const pid = await s.pending({ shares: 5, price: 310_200n })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await s.req('POST', s.at(pid), { seen: await s.seenOf(pid) })
      expect(res.status).toBe(201)
      expect(typeof res.body.fillId).toBe('number')
    } finally {
      errors.mockRestore()
    }
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('confirmed')
    expect(s.f.ib.fills).toHaveLength(2)
  })

  test('a resend step that fails is logged and answers resent false: the confirm stands', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 5, price: 310_200n })
    s.f.repos.ibDayLogRepo.insert = async () => { throw new Error('db down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await s.req('POST', s.at(pid), { seen: await s.seenOf(pid) })
      expect(res).toMatchObject({ status: 201, body: { resent: false } })
    } finally {
      errors.mockRestore()
    }
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('confirmed')
  })

  test('409 for a decided row, with nothing sent; 404 for an unknown id', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 5, price: 310_200n })
    expect((await s.req('POST', s.at(pid), { seen: await s.seenOf(pid) })).status).toBe(201)
    const before = s.stored()
    const sentBefore = s.f.sent.length
    expect(await s.req('POST', s.at(pid), NOT_LISTED)).toEqual(NOT_PENDING)
    const rejected = await s.pending({ shares: 3, price: 310_200n }, false)
    await s.req('POST', `/api/ib/runs/${s.runId}/pending/${rejected}/reject`)
    expect(await s.req('POST', s.at(rejected), NOT_LISTED)).toEqual(NOT_PENDING)
    expect(await s.req('POST', s.at(999), NOT_LISTED)).toEqual(NOT_FOUND)
    expect(s.stored()).toEqual(before)
    expect(s.f.sent).toHaveLength(sentBefore)
  })

  test('422 with the code for a refusal; nothing is stored and nothing is sent', async () => {
    const s = await threeDays()
    // 215 shares on Tuesday only fit once Monday's assumed buy is settled.
    const settleFirst = await s.pending({ shares: 215, price: 310_000n, filledOn: A_NEXT })
    const future = await s.pending({ filledOn: '2026-12-10' }, false)
    const before = s.stored()
    expect(await s.req('POST', s.at(settleFirst), { seen: await s.seenOf(settleFirst) })).toEqual({ status: 422, body: { error: 'ib-settle-first' } })
    expect(await s.req('POST', s.at(future), { seen: await s.seenOf(future) })).toEqual({ status: 422, body: { error: 'fill-date-in-future' } })
    expect(s.stored()).toEqual(before)
    expect(s.f.sent).toEqual([])
    expect((await s.req('GET', `/api/ib/runs/${s.runId}/pending`)).body).toHaveLength(2)
    expect(s.f.captureImages).toHaveLength(1)
  })
})

describe('the `seen` of the confirm', () => {
  const SEEN = { label: 'as-expected', kind: 'main', marked: false }

  test('201 when the row reads as the page showed it', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const rows = (await s.req('GET', `/api/ib/runs/${s.runId}/pending`)).body
    expect([rows[0].label, rows[0].order.kind, rows[0].dupPrice]).toEqual(['as-expected', 'main', null])
    expect((await s.req('POST', s.at(pid), { seen: SEEN })).status).toBe(201)
  })

  test('409 ib-pending-changed when the day was booked as assumed since the page was read: nothing is stored or sent', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    expect((await s.settle(A_DAY)).status).toBe(200)
    const before = s.stored()
    const sentBefore = s.f.sent.length
    expect(await s.req('POST', s.at(pid), { seen: SEEN })).toEqual({ status: 409, body: { error: 'ib-pending-changed' } })
    expect(s.stored()).toEqual(before)
    expect(s.f.sent).toHaveLength(sentBefore)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('pending')
    expect(s.f.captureImages).toHaveLength(1)
  })

  test('422 invalid-body for a seen that is not an object of that shape; nothing is stored', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const before = s.stored()
    for (const seen of [null, 'x', {}, { ...SEEN, label: 'nope' }, { ...SEEN, kind: 3 }, { ...SEEN, marked: 'no' }]) {
      expect(await s.req('POST', s.at(pid), { seen })).toEqual({ status: 422, body: { error: 'invalid-body' } })
    }
    expect(s.stored()).toEqual(before)
  })
})

describe('scoping and authentication', () => {
  test('another strategy\'s run, a malformed id, an unknown run and another run\'s row answer 404', async () => {
    const s = await threeDays()
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    const vr = (await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'SOXL', cashCents: 1_000_000 })).body.id as number
    for (const rid of [mr, vr, 'abc', 999_999]) expect(await s.req('POST', `/api/ib/runs/${rid}/pending/1/confirm`)).toEqual(NOT_FOUND)
    expect(await s.req('POST', s.at('abc'))).toEqual(NOT_FOUND)
    const other = (await s.req('POST', '/api/ib/runs', { name: 'other', ticker: 'SOXL', poolCents: 200_000 })).body.id as number
    const [foreign] = await s.f.repos.ibPendingRepo.insertMany([{ runId: other, captureId: 9, side: 'buy', shares: 1, price: 10_000n, fee: 0, filledOn: A_START, dateRead: true, dupPrice: null, orderPrice: null }])
    expect(await s.req('POST', s.at(foreign!), NOT_LISTED)).toEqual(NOT_FOUND)
    expect((await s.f.repos.ibPendingRepo.get(other, foreign!))!.status).toBe('pending')
  })

  test('no token answers 401', async () => {
    const s = await threeDays()
    expect((await s.app.request(s.at(1), { method: 'POST', headers: json })).status).toBe(401)
  })
})
