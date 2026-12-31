import { describe, expect, it } from 'bun:test'
import { feeCents, formatUsd } from '@st/core/money'
import type { IbOrderDto } from '../src/domain/ib/order-wire'
import { ibStatusBlocks } from '../src/wire/ib-status'
import { A_COST_PPM, A_TICKER, order } from './ib-assumed-fixture'
import { assumedHttp, fillBody } from './ib-assumed-http-fixture'
import { priceAtLastClose } from './ib-day-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'

/** Wednesday 2026-12-09, 10:35 New York. */
const WED_1035 = '2026-12-09T15:35:00Z'
const WED = '2026-12-09'

/** 100 shares held; the orders of the plan were sent at 04:30 and a regular candle of 10:00 reached the take-profit. */
async function wednesday() {
  const s = await assumedHttp(WED_1035)
  priceAtLastClose(s.f)
  const k = candlesKit(s.f, s.runId, A_TICKER)
  await s.hold(100)
  await s.close('2026-12-08', 310_000n, 318_000n)
  const detail = async () => (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
  const base = await detail()
  const planned: IbOrderDto[] = base.plan.orders
  const tp = planned.find((o) => o.kind === 'take-profit')!
  await k.sentAt(WED, '04:30', planned.map((o) => order(o.side, o.type as 'loc', o.kind as 'main', o.price === null ? null : BigInt(o.price), o.shares, o.remarks as [])))
  const price = BigInt(tp.price!)
  k.candle(WED, '10:00', 'regular', price + 1_000n)
  return { ...s, ...k, detail, base, planned, tp, price }
}

describe('GET /api/ib/runs/:id on the day itself, with the take-profit reached', () => {
  it('plan.early names the day; the figures count the sale; orders, sent and pendingCount are as they were', async () => {
    const s = await wednesday()
    expect(s.tp.type).toBe('limit')
    const body = await s.detail()
    const fee = feeCents(s.price, s.tp.shares, A_COST_PPM)
    expect(body.plan.early).toEqual([{
      date: WED, order: s.tp, seen: { by: 'candle', at: new Date(nyAt(WED, '10:00') * 1000).toISOString(), session: 'regular' }, place: 'before-close', why: 'assumed',
    }])
    expect(body.plan.orders).toEqual(s.planned)
    expect(body).toMatchObject({ sent: 'same', pendingCount: 0, warnDays: [{ date: WED, assumedFills: null }] })
    expect(body.plan.assumedDays).toEqual([])
    expect(body.plan.notCountedYet).toBeNull()
    const sale = Number((s.price * BigInt(s.tp.shares)) / 100n)
    expect(body.books).toMatchObject({ shares: s.base.books.shares - s.tp.shares, cashCents: s.base.books.cashCents + sale - fee, runFeesCents: s.base.books.runFeesCents + fee })
    // The plan's own figures are the morning's: the fill counts from the next trading morning.
    expect(body.plan).toMatchObject({ shares: s.base.plan.shares, cashCents: s.base.plan.cashCents })
  })

  it('the runs list, the dashboard and /status count the sale', async () => {
    const s = await wednesday()
    const sale = Number((s.price * BigInt(s.tp.shares)) / 100n) - feeCents(s.price, s.tp.shares, A_COST_PPM)
    const left = s.base.books.shares - s.tp.shares
    expect((await s.req('GET', '/api/ib/runs')).body).toMatchObject([{ id: s.runId, shares: left, cashCents: s.base.books.cashCents + sale, pendingCount: 0 }])
    const dash = (await s.req('GET', '/api/dashboard')).body.groups[2].runs
    expect(dash).toMatchObject([{ id: s.runId, shares: left, cashCents: s.base.books.cashCents + sale, waiting: 0 }])
  })

  it('/status counts the sale: its shares and cash are the books\' with the early sale', async () => {
    const s = await wednesday()
    const sale = Number((s.price * BigInt(s.tp.shares)) / 100n) - feeCents(s.price, s.tp.shares, A_COST_PPM)
    const left = s.base.books.shares - s.tp.shares
    const cash = (cents: number) => `$${(cents / 100).toFixed(2)}`
    const [block] = await ibStatusBlocks(s.f.repos, 'en', WED, WED)
    expect(block).toContain(`Shares: ${left}  Cash: ${cash(s.base.books.cashCents + sale)}`)
    s.f.bars.rows.length = 0
    const [without] = await ibStatusBlocks(s.f.repos, 'en', WED, WED)
    expect(without).toContain(`Shares: ${s.base.books.shares}  Cash: ${cash(s.base.books.cashCents)}`)
  })

  it('without the candle the figures are the booked ones', async () => {
    const s = await wednesday()
    s.f.bars.rows.length = 0
    const body = await s.detail()
    expect(body.plan.early).toEqual([])
    expect(body.books).toMatchObject({ shares: s.base.books.shares, cashCents: s.base.books.cashCents })
  })

  it('a typed take-profit fill: the day says booked and the figures count the booked fill once', async () => {
    const s = await wednesday()
    const typed = await s.addFill(fillBody('sell', s.tp.shares, formatUsd(s.price), WED, 'take-profit'))
    expect(typed.status).toBe(201)
    const body = await s.detail()
    expect(body.plan.early).toMatchObject([{ date: WED, why: 'booked', order: s.tp }])
    const sale = Number((s.price * BigInt(s.tp.shares)) / 100n)
    expect(body.books).toMatchObject({ shares: s.base.books.shares - s.tp.shares, cashCents: s.base.books.cashCents + sale })
    expect((await s.req('GET', '/api/ib/runs')).body).toMatchObject([{ shares: s.base.books.shares - s.tp.shares }])
  })
})
