import { describe, expect, spyOn, test } from 'bun:test'
import { A_DAY, A_NEXT, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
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
    const res = await s.req('POST', `/api/ib/runs/${id}/resend`)
    expect(res.status).toBe(200)
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['resend', DAY]])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ provisional: false, ref: { price: '105000', source: 'premarket' } })
    expect(JSON.parse(s.f.ib.logs[0]!.ordersJson)[0]).toMatchObject({ kind: 'main', price: '115500' })
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: DAY, price: 105_000n, source: 'premarket' }])
  })

  test('with no candle, at 09:00 of the order day, the Resend row is a resend row with a provisional state', async () => {
    const { s, id } = await seeded(NINE)
    await s.req('POST', `/api/ib/runs/${id}/resend`)
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['resend'])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson).provisional === true).toBe(true)
    expect(s.f.ib.refs).toEqual([])
  })

  test('at 07:00 a resend is a resend row with a provisional state even with the candle stored', async () => {
    const { s, id } = await seeded(SEVEN)
    candle(s, 105_000n)
    await s.req('POST', `/api/ib/runs/${id}/resend`)
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['resend'])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson).provisional === true).toBe(true)
    expect(s.f.ib.refs).toEqual([])
  })
})

const CHATS = ['42']
const EIGHT = '2026-12-08T13:00:00Z' // 08:00 New York
const TEN_PAST_SEVEN = '2026-12-08T12:10:00Z' // 07:10 New York

/** 100 shares held, Monday's orders sent and assumed (its buy fills at the close), nothing sent for Tuesday and no reference stored for it. */
async function assumedMonday(now: string, withCandle: boolean) {
  const s = await assumedHttp(now, { allowedChatIds: CHATS })
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  if (withCandle) candle(s, 312_000n)
  return s
}
const resends = (s: Awaited<ReturnType<typeof assumedMonday>>) => s.f.ib.logs.filter((l) => l.tradeDate === A_NEXT && l.kind !== 'morning')

describe('a settle and the 04:00 candle', () => {
  test('at 09:00 the settle sends the day\'s orders once, final, on the candle\'s price, which is stored', async () => {
    const s = await assumedMonday(NINE, true)
    const res = await s.settle(A_DAY)
    expect(res).toMatchObject({ status: 200, body: { days: [{ date: A_DAY }], resent: true } })
    expect(resends(s).map((l) => l.kind)).toEqual(['resend'])
    expect(JSON.parse(resends(s)[0]!.stateJson)).toMatchObject({ provisional: false, ref: { price: '312000', source: 'premarket' } })
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: A_NEXT, price: 312_000n, source: 'premarket' }])
  })

  test('at 07:10 the plan is provisional: nothing is sent, stored or logged', async () => {
    const s = await assumedMonday(TEN_PAST_SEVEN, true)
    expect(await s.settle(A_DAY)).toMatchObject({ status: 200, body: { resent: false } })
    expect(resends(s)).toEqual([])
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.refs).toEqual([])
  })

  test('at 09:00 with no candle stored the plan is provisional: nothing is sent or stored', async () => {
    const s = await assumedMonday(NINE, false)
    expect(await s.settle(A_DAY)).toMatchObject({ status: 200, body: { resent: false } })
    expect(resends(s)).toEqual([])
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.refs).toEqual([])
  })
})

describe('a plan blocked by an expected split and the 04:00 candle', () => {
  test('the reading stores the candle as the reference, the plan stays blocked with no orders, nothing is sent and Resend answers 409', async () => {
    const s = await assumedHttp(EIGHT, { allowedChatIds: CHATS })
    await s.hold(100)
    await s.close(A_DAY, 310_000n)
    s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: A_NEXT }])
    candle(s, 155_000n)
    const detail = await s.detail()
    expect(detail.plan).toMatchObject({ blocked: 'split-expected', orders: [], date: A_NEXT })
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: A_NEXT, price: 155_000n, source: 'premarket' }])
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toEqual([])
    expect(await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toEqual([])
  })

  test('a settle on such a run sends nothing either', async () => {
    const s = await assumedHttp(EIGHT, { allowedChatIds: CHATS })
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n)
    s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: A_NEXT }])
    candle(s, 155_000n)
    const errors = spyOn(console, 'error').mockImplementation(() => {}) // a send that is tried and fails is logged, not thrown
    try {
      expect(await s.settle(A_DAY)).toMatchObject({ status: 200, body: { days: [{ date: A_DAY }], resent: false } })
      expect(errors).not.toHaveBeenCalled()
    } finally {
      errors.mockRestore()
    }
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: A_NEXT, price: 155_000n, source: 'premarket' }])
  })
})
