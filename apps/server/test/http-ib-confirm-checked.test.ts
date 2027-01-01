import { describe, expect, spyOn, test } from 'bun:test'
import { createRun } from './http-fakes'
import { A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS, order } from './ib-assumed-fixture'
import { WED_AM, assumedHttp } from './ib-assumed-http-fixture'
import { press } from './ib-press-http-fixture'
import { fixSent } from './ib-plan-fixture'

const NOT_FOUND = { status: 404, body: { error: 'not found' } }
const INVALID = { status: 422, body: { error: 'invalid-body' } }
const CHATS = ['42', '43']
const THU = '2026-12-03'
const FRI = '2026-12-04'
const NOT_TOLD = { orders: null }
/** The plain notices sent, one per chat told. */
const notices = (s: { f: { sent: { text: string }[] } }) => s.f.sent.filter((m) => m.text.includes('no longer match the books')).length

/** 100 shares booked; 12-07's close of $30.00 fills both buys of 12 (assumed); 12-08 fills nothing. Wednesday's plan is final and was sent. */
async function twoDays() {
  const s = await assumedHttp(WED_AM, { allowedChatIds: CHATS })
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 300_000n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
  await fixSent(s.f.repos, s.runId, '2026-12-09')
  expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
  return press(s)
}

describe('POST /api/ib/runs/:id/pending/confirm-checked', () => {
  test('404 for an unknown run, a VR run, an MR run or a malformed id', async () => {
    const s = press(await assumedHttp(WED_AM))
    const vr = (await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 })).body.id as number
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    for (const id of ['999', vr, mr, 'abc']) expect(await s.req('POST', `/api/ib/runs/${id}/pending/confirm-checked`, { groups: [] })).toEqual(NOT_FOUND)
  })

  test('422 invalid-body, including an A key in take', async () => {
    const s = press(await assumedHttp(WED_AM))
    const group = { day: A_DAY, version: '0123456789abcdef', take: [], delete: [], keep: [] }
    const bodies: unknown[] = [
      {}, { groups: 'x' }, { groups: [{ ...group, version: 'nope' }] }, { groups: [{ ...group, take: [{ key: 'A0' }] }] }, { groups: [{ ...group, side: 'buy' }] },
      { groups: [{ ...group, settle: { filled: [1, 1] } }] }, { groups: [group, group] }, { groups: [], accept: { day: 'x' } },
    ]
    for (const body of bodies) expect(await s.req('POST', s.url, body)).toEqual(INVALID)
    const bad = await s.app.request(s.url, { method: 'POST', headers: { 'content-type': 'application/json', ...s.auth }, body: '{nope' })
    expect(bad.status).toBe(422)
  })

  test('200 with days, ask and orders', async () => {
    const s = await twoDays()
    const res = await s.post({ [A_DAY]: { settle: [0] } })
    expect(res).toEqual({
      status: 200,
      body: { days: [{ day: A_DAY, groups: [A_DAY], status: 'done', booked: 1, deleted: 0, cleared: 0, applied: 0, settled: 1, refused: [] }], ask: null, orders: 'differ' },
    })
    expect(s.f.ib.fills.find((f) => f.filledOn === A_DAY && f.source === 'manual')).toMatchObject({ side: 'buy', shares: 12, price: 300_000n, orderKind: 'main' })
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
  })

  test('a "Nothing filled" press books and deletes nothing and raises the plain notice, once', async () => {
    const s = await twoDays()
    const sentBefore = s.f.sent.length, resendsBefore = s.resends()
    const res = await s.post({ [A_DAY]: { settle: [] }, [A_NEXT]: { settle: [] } })
    const nothing = { status: 'done', booked: 0, deleted: 0, settled: 1 }
    expect(res.body.days).toMatchObject([{ day: A_DAY, ...nothing }, { day: A_NEXT, ...nothing }])
    expect(res.body).toMatchObject({ orders: 'differ' })
    expect(s.resends()).toBe(resendsBefore)
    expect(notices(s)).toBe(CHATS.length)
    expect(s.f.sent).toHaveLength(sentBefore + CHATS.length)
  })

  test('a database error while an assumed day is settled answers 500, not a refusal, after the plain notice is sent', async () => {
    const s = await twoDays()
    const sentBefore = s.f.sent.length, resendsBefore = s.resends()
    const body = await s.bodyFor({ [A_DAY]: { settle: [] }, [A_NEXT]: { settle: [] } })
    const real = s.f.repos.ibSettledDayRepo.settle
    let calls = 0
    s.f.repos.ibSettledDayRepo.settle = async (...a) => { if (++calls === 2) throw new Error('the database went away'); return real(...a) }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await s.req('POST', s.url, body)).toEqual({ status: 500, body: { error: 'internal' } })
    } finally {
      errors.mockRestore()
    }
    expect(calls).toBe(2)
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
    expect(s.resends()).toBe(resendsBefore)
    expect(notices(s)).toBe(CHATS.length)
    expect(s.f.sent).toHaveLength(sentBefore + CHATS.length)
  })

  test('a cycle-end ask answers its book with the prices as strings, and nothing is sent; with its token in accept the press books the end', async () => {
    const s = press(await assumedHttp(WED_AM, { allowedChatIds: CHATS }))
    await s.f.repos.ibFillRepo.insert({ runId: s.runId, side: 'buy', shares: 10, price: 315_000n, fee: 0, filledOn: A_START, source: 'manual', orderKind: null, orderPrice: null })
    await s.sent(THU, [order('buy', 'loc', 'main', 320_000n, 2)])
    await s.close(THU, 310_000n)
    await s.sent(FRI, [order('sell', 'moc', 'quarter', null, 2)])
    await s.close(FRI, 310_000n)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
    await s.close(A_DAY, 310_000n)
    await s.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 10)])
    await s.close(A_NEXT, 340_000n)
    const sell = await s.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: A_NEXT })
    const sentBefore = s.f.sent.length
    const before = s.stored()
    const ticks = { [A_NEXT]: { take: [`L${sell}`] } }
    const res = await s.post(ticks)
    expect(res.status).toBe(200)
    expect(res.body.days).toMatchObject([{ day: A_NEXT, status: 'not-run' }])
    expect(res.body.ask).toEqual({
      day: A_NEXT, kind: 'cycle-end', endsOn: '2026-12-09', seq: 1, token: expect.stringMatching(/^[0-9a-f]{12}$/), leaves: [], later: [],
      book: [
        { date: THU, fills: [{ side: 'buy', kind: 'main', shares: 2, price: '310000' }] },
        { date: FRI, fills: [{ side: 'sell', kind: 'quarter', shares: 2, price: '310000' }] },
        { date: A_DAY, fills: [] },
      ],
    })
    expect(res.body).toMatchObject(NOT_TOLD)
    expect(s.f.sent).toHaveLength(sentBefore)
    expect(s.stored()).toEqual(before)

    const accepted = await s.post(ticks, { day: A_NEXT, acceptCycleEnd: res.body.ask.token })
    expect(accepted.body).toMatchObject({ days: [{ day: A_NEXT, status: 'done', booked: 1 }], ask: null })
    expect((await s.f.repos.ibPendingRepo.get(s.runId, sell))!.status).toBe('confirmed')
    expect(s.f.ib.cycles).toHaveLength(2)
  })
})
