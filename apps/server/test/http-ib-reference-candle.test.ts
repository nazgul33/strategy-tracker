import { describe, expect, test } from 'bun:test'
import { ibSetup, newIbRun, seedClose, type IbSetup } from './ib-http-fixture'

const DAY = '2026-12-08'
const NINE = '2026-12-08T14:00:00Z' // 09:00 New York
const SEVEN = '2026-12-08T12:00:00Z' // 07:00 New York
const SEVEN_29 = '2026-12-08T12:29:59Z'
const SEVEN_30 = '2026-12-08T12:30:00Z'

/** The 04:00 candle of TQQQ on `day` as the collector stores it; a later run of the day may rewrite its close. */
function candle(s: IbSetup, close: bigint, day = DAY): void {
  const startAt = Date.parse(`${day}T09:00:00Z`) / 1000
  const row = { startAt, endAt: startAt + 1800, tradeDate: day, session: 'pre' as const, open: close, high: close, low: close, close, volume: 0n, ticker: 'TQQQ', barSize: '30m' as const }
  const at = s.f.bars.rows.findIndex((r) => r.startAt === startAt)
  if (at < 0) s.f.bars.rows.push(row)
  else s.f.bars.rows[at] = row
}

async function seeded(now: string) {
  const s = await ibSetup(now)
  const id = await newIbRun(s, { costPpm: 0 })
  await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
  return { s, id }
}
const planOf = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body.plan

describe('GET /api/ib/runs/:id and the 04:00 candle', () => {
  test('at 09:00 with no stored reference and the candle stored: the plan is final on the candle, which is stored; a later rewrite does not move it', async () => {
    const { s, id } = await seeded(NINE)
    candle(s, 105_000n)
    const plan = await planOf(s, id)
    expect(plan).toMatchObject({ provisional: false, ref: { price: '105000', source: 'premarket' } })
    expect(plan.orders[0].price).toBe('115500')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: DAY, price: 105_000n, source: 'premarket' }])
    candle(s, 120_000n)
    expect(await planOf(s, id)).toMatchObject({ provisional: false, ref: { price: '105000', source: 'premarket' } })
    expect(s.f.ib.refs).toHaveLength(1)
  })

  test('no candle: provisional on the last close and nothing stored, as before', async () => {
    const { s, id } = await seeded(NINE)
    expect(await planOf(s, id)).toMatchObject({ provisional: true, ref: { price: '100000', source: 'provisional-close' } })
    expect(s.f.ib.refs).toEqual([])
  })

  test('a stored reference is never replaced by the candle', async () => {
    const { s, id } = await seeded(NINE)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 102_000n, source: 'premarket' })
    candle(s, 105_000n)
    expect(await planOf(s, id)).toMatchObject({ provisional: false, ref: { price: '102000', source: 'premarket' } })
    expect(s.f.ib.refs).toHaveLength(1)
  })

  test('at 07:00 and at 07:29:59 New York: provisional and nothing stored; from 07:30:00 the candle is taken', async () => {
    const { s, id } = await seeded(SEVEN)
    candle(s, 105_000n)
    expect(await planOf(s, id)).toMatchObject({ provisional: true, ref: { source: 'provisional-close' } })
    s.setNow(SEVEN_29)
    expect(await planOf(s, id)).toMatchObject({ provisional: true })
    expect(s.f.ib.refs).toEqual([])
    s.setNow(SEVEN_30)
    expect(await planOf(s, id)).toMatchObject({ provisional: false, ref: { price: '105000', source: 'premarket' } })
    expect(s.f.ib.refs).toHaveLength(1)
  })

  test('after 16:00 the order day is tomorrow: provisional, and today\'s candle is not stored for it', async () => {
    const { s, id } = await seeded('2026-12-08T22:00:00Z')
    await seedClose(s, 'TQQQ', DAY, 100_000n)
    candle(s, 105_000n)
    candle(s, 106_000n, '2026-12-09')
    expect(await planOf(s, id)).toMatchObject({ date: '2026-12-09', provisional: true, ref: { source: 'provisional-close' } })
    expect(s.f.ib.refs).toEqual([])
  })
})

describe('POST /api/ib/runs/:id/resend and the 04:00 candle', () => {
  test('at 09:00 after a hold was answered: a resend row, not provisional, on the candle\'s price', async () => {
    const { s, id } = await seeded(NINE)
    candle(s, 105_000n)
    const res = await s.req('POST', `/api/ib/runs/${id}/resend`, { send: false })
    expect(res.status).toBe(200)
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['resend', DAY]])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ provisional: false, ref: { price: '105000', source: 'premarket' } })
    expect(JSON.parse(s.f.ib.logs[0]!.ordersJson)[0]).toMatchObject({ kind: 'main', price: '115500' })
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: DAY, price: 105_000n, source: 'premarket' }])
  })

  test('with no candle the row is a provisional one, as before', async () => {
    const { s, id } = await seeded(NINE)
    await s.req('POST', `/api/ib/runs/${id}/resend`, { send: false })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['provisional'])
    expect(s.f.ib.refs).toEqual([])
  })

  test('at 07:00 a resend is provisional even with the candle stored', async () => {
    const { s, id } = await seeded(SEVEN)
    candle(s, 105_000n)
    await s.req('POST', `/api/ib/runs/${id}/resend`, { send: false })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['provisional'])
    expect(s.f.ib.refs).toEqual([])
  })
})
