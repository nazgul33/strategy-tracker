import { describe, expect, test } from 'bun:test'
import { ibSetup, newIbRun, seedClose, type IbSetup } from './ib-http-fixture'

const DAY = '2026-12-08'
const SIX = '2026-12-08T11:00:00Z' // 06:00 New York
const FOUR_TEN = '2026-12-08T09:10:00Z' // 04:10 New York
const EIGHT = '2026-12-08T13:00:00Z' // 08:00 New York

async function seeded(over: Parameters<typeof ibSetup>[1] = {}, at = SIX) {
  const calls: string[] = []
  const price = { value: 105_000n as bigint | null }
  const s = await ibSetup(at, {
    askSplits: async (ticker, today) => { calls.push(`splits:${ticker}:${today}`); return false },
    fetchPreMarketPrice: async (ticker) => { calls.push(`price:${ticker}`); return price.value },
    morningIdle: async () => { calls.push('idle') },
    ...over,
  })
  const id = await newIbRun(s, { costPpm: 0 })
  await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
  return { s, id, calls, price }
}
const planOf = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
const press = (s: IbSetup, id: number) => s.req('POST', `/api/ib/runs/${id}/reference`)

/** The orders the 04:30 pass would have sent on the last close: the provisional plan's own, as a `morning` row. */
async function sentAtMorning(s: IbSetup, id: number): Promise<void> {
  const { plan } = await planOf(s, id)
  await s.f.repos.ibDayLogRepo.insert({
    runId: id, tradeDate: DAY, kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: JSON.stringify({ cycleSeq: 1 }), ordersJson: JSON.stringify(plan.orders),
  })
}

describe('POST /api/ib/runs/:id/reference', () => {
  test('orders sent at 04:30 on the last close, the press stores a price that changes them: stored, resent, one replacement message', async () => {
    const { s, id } = await seeded()
    await sentAtMorning(s, id)
    expect(await press(s, id)).toEqual({ status: 200, body: { outcome: 'stored', resent: true, delivered: true } })
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: DAY, price: 105_000n, source: 'premarket' }])
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['morning', DAY], ['resend', DAY]])
    expect(JSON.parse(s.f.ib.logs[1]!.stateJson)).toMatchObject({ provisional: false, ref: { price: '105000', source: 'premarket' } })
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text).toContain('These replace the orders sent earlier today.')
    expect(await planOf(s, id)).toMatchObject({ plan: { provisional: false }, sent: 'same' })
  })

  test('at 08:00 with the 04:00 candle stored and no reference: the press stores the candle\'s close when the provider has none, and sends the replacement', async () => {
    const { s, id, calls, price } = await seeded({}, EIGHT)
    price.value = null
    const startAt = Date.parse(`${DAY}T09:00:00Z`) / 1000
    await sentAtMorning(s, id)
    s.f.bars.rows.push({ startAt, endAt: startAt + 1800, tradeDate: DAY, session: 'pre', open: 105_000n, high: 105_000n, low: 105_000n, close: 105_000n, volume: 0n, ticker: 'TQQQ', barSize: '30m' })
    expect(s.f.ib.refs).toEqual([])
    expect(await press(s, id)).toEqual({ status: 200, body: { outcome: 'stored', resent: true, delivered: true } })
    expect(calls).toEqual(['idle', `splits:TQQQ:${DAY}`, 'price:TQQQ'])
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: DAY, price: 105_000n, source: 'premarket' }])
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning', 'resend'])
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text).toContain('These replace the orders sent earlier today.')
  })

  test('no orders sent today: stored, not resent, no row and no message; the run page reads sent "none"', async () => {
    const { s, id } = await seeded()
    expect(await press(s, id)).toEqual({ status: 200, body: { outcome: 'stored', resent: false, delivered: false } })
    expect(s.f.ib.refs).toHaveLength(1)
    expect(s.f.ib.logs).toEqual([])
    expect(s.f.sent).toEqual([])
    expect(await planOf(s, id)).toMatchObject({ plan: { provisional: false }, sent: 'none' })
  })

  test('at 04:10: too-early, nothing stored, logged or sent', async () => {
    const { s, id, calls } = await seeded({}, FOUR_TEN)
    await sentAtMorning(s, id)
    expect(await press(s, id)).toEqual({ status: 200, body: { outcome: 'too-early', resent: false, delivered: false } })
    expect(s.f.ib.refs).toEqual([])
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
    expect(s.f.sent).toEqual([])
    expect(calls).toEqual([])
  })

  test('a paused run pressed at 04:10: too-early, with no wait and no request', async () => {
    const { s, id, calls } = await seeded({}, FOUR_TEN)
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    expect(await press(s, id)).toEqual({ status: 200, body: { outcome: 'too-early', resent: false, delivered: false } })
    expect(calls).toEqual([])
    expect(s.f.ib.refs).toEqual([])
  })

  test('no price: no-price, nothing stored, logged or sent', async () => {
    const { s, id, price } = await seeded()
    price.value = null
    await sentAtMorning(s, id)
    expect(await press(s, id)).toEqual({ status: 200, body: { outcome: 'no-price', resent: false, delivered: false } })
    expect(s.f.ib.refs).toEqual([])
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
    expect(s.f.sent).toEqual([])
  })

  test('a reference stored meanwhile: final, resent false, the stored row unchanged', async () => {
    const { s, id, calls } = await seeded()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 102_000n, source: 'premarket' })
    expect(await press(s, id)).toEqual({ status: 200, body: { outcome: 'final', resent: false, delivered: false } })
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: DAY, price: 102_000n, source: 'premarket' }])
    expect(calls).not.toContain('price:TQQQ')
  })

  test('a paused run: blocked, resent false, nothing stored', async () => {
    const { s, id } = await seeded()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    expect(await press(s, id)).toEqual({ status: 200, body: { outcome: 'blocked', resent: false, delivered: false } })
    expect(s.f.ib.refs).toEqual([])
  })

  test('a reported split pending: 409 ib-split-pending, nothing stored or fetched', async () => {
    const calls: string[] = []
    const { s, id } = await seeded({ askSplits: async () => true, fetchPreMarketPrice: async () => { calls.push('price'); return 105_000n } })
    expect(await press(s, id)).toEqual({ status: 409, body: { error: 'ib-split-pending' } })
    expect(s.f.ib.refs).toEqual([])
    expect(calls).toEqual([])
  })

  test('waits for a running pass: askSplits is not called before morningIdle resolves; then final, nothing sent', async () => {
    let release!: () => void
    const idle = new Promise<void>((resolve) => { release = resolve })
    const order: string[] = []
    const { s, id } = await seeded({
      morningIdle: async () => { order.push('idle-start'); await idle; order.push('idle-end') },
      askSplits: async () => { order.push('splits'); return false },
    })
    const pending = press(s, id)
    await new Promise((r) => setTimeout(r, 20))
    expect(order).toEqual(['idle-start'])
    // The pass stores the day's reference meanwhile.
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 101_000n, source: 'premarket' })
    release()
    expect(await pending).toEqual({ status: 200, body: { outcome: 'final', resent: false, delivered: false } })
    expect(order).toEqual(['idle-start', 'idle-end', 'splits'])
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: DAY, price: 101_000n, source: 'premarket' }])
    expect(s.f.sent).toEqual([])
  })

  test('without askSplits: 503 off; an unknown run: 404', async () => {
    const { s, id } = await seeded({ askSplits: undefined })
    expect(await press(s, id)).toEqual({ status: 503, body: { error: 'off' } })
    expect(s.f.ib.refs).toEqual([])
    const on = await seeded()
    expect(await press(on.s, 9999)).toEqual({ status: 404, body: { error: 'not found' } })
  })
})

describe('POST /api/ib/runs/:id/resend', () => {
  test('with no body it sends: the row is written and the message goes out', async () => {
    const { s, id } = await seeded()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 105_000n, source: 'premarket' })
    const res = await s.req('POST', `/api/ib/runs/${id}/resend`)
    expect(res).toMatchObject({ status: 200, body: { sent: true } })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['resend'])
    expect(s.f.sent).toHaveLength(1)
  })

  test('a body of send: false is not read any more: it sends', async () => {
    const { s, id } = await seeded()
    expect(await s.req('POST', `/api/ib/runs/${id}/resend`, { send: false })).toMatchObject({ status: 200, body: { sent: true } })
    expect(s.f.sent).toHaveLength(1)
  })
})
