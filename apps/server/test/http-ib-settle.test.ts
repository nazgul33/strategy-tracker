import { describe, expect, it, spyOn } from 'bun:test'
import { feeCents } from '@st/core/money'
import { acceptEnd } from './ib-accept-end'
import { json } from './http-fakes'
import { A_COST_PPM, A_DAY, A_NEXT, A_START, DAY_ORDERS, order } from './ib-assumed-fixture'
import { FRI, assumedHttp, refused, sellAtClose, type AssumedHttp } from './ib-assumed-http-fixture'
import { priceAtLastClose } from './ib-day-fixture'

// No reference price is stored in these cases, so the orders of the order day are never final and nothing is sent: `resent` is false.
const NOTHING = { status: 200, body: { days: [], left: [], fillIds: [], resent: false, delivered: false } }
const fee = (price: bigint, shares: number): number => feeCents(price, shares, A_COST_PPM)
/** The stored fills after the first, which every case seeds: what a settle booked. */
const booked = (s: AssumedHttp) => s.f.ib.fills.slice(1).map((f) => [f.filledOn, f.side, f.shares, f.price, f.fee, f.source, f.orderKind, f.orderPrice])
const figures = async (s: AssumedHttp) => {
  const d = await s.detail()
  return { books: d.books, orders: d.plan.orders }
}

/**
 * 100 shares booked. The Friday's close of $31.20 fills a market-on-close sell of 10, the close of 12-07 ($31.02) fills the main buy of 12,
 * and no order sent on 12-08 is reached by its close of $32.00.
 */
async function threeDays() {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(FRI, sellAtClose(10))
  await s.close(FRI, 312_000n)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  return s
}
const FRI_SELL = [FRI, 'sell', 10, 312_000n, fee(312_000n, 10), 'assumed', 'quarter', null]
const DAY_BUY = [A_DAY, 'buy', 12, 310_200n, fee(310_200n, 12), 'assumed', 'main', 314_000n]

describe('IB "Filled as assumed"', () => {
  it('books the assumed fills and marks the day; no figure changes', async () => {
    const s = await assumedHttp()
    priceAtLastClose(s.f)
    await s.hold(100)
    // The sell of 110 sent on the Friday was never possible with 100 shares: that day is a misfit, and the press leaves it.
    await s.sent(FRI, sellAtClose(110))
    await s.close(FRI, 312_000n)
    await s.sent(A_DAY, DAY_ORDERS)
    // The high of $36.50 reaches the take-profit sell of 75 at $36.20, and the close of $31.02 fills the main buy of 12.
    await s.close(A_DAY, 310_200n, 365_000n)
    await s.close(A_NEXT, 320_000n)
    expect(await s.flags()).toEqual([[FRI, 'misfit'], [A_DAY, null]])
    const before = await figures(s)
    expect(before.books.shares).toBe(100 - 75 + 12)
    expect(before.orders.length).toBeGreaterThan(0)

    const res = await s.settle(A_DAY)
    const left = [{ date: FRI, flag: 'misfit' }]
    expect(res).toEqual({ status: 200, body: { days: [{ date: A_DAY, fills: 2 }], left, fillIds: s.f.ib.fills.slice(1).map((f) => f.id), resent: true, delivered: true } })
    // The limit sell filled during the day, before the close: it is stored first, so the average price is what it was while assumed.
    expect(booked(s)).toEqual([
      [A_DAY, 'sell', 75, 362_000n, fee(362_000n, 75), 'assumed', 'take-profit', 362_000n],
      DAY_BUY,
    ])
    expect(res.body.fillIds[1]).toBeGreaterThan(res.body.fillIds[0])
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    // The day left keeps its flag, and the answer names exactly the days still flagged.
    expect(await s.flags()).toEqual([[FRI, 'misfit']])
    expect(res.body.left.map((d: { date: string; flag: string }) => [d.date, d.flag])).toEqual(await s.flags())
    expect(await figures(s)).toEqual(before)
  })

  it('a day with a booked take-profit fill: that fill stands, and the rest is booked after it', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 365_000n)
    await s.close(A_NEXT, 320_000n)
    // The take-profit filled at $36.25 and is booked; it does not settle the day, whose main buy of 12 is still assumed.
    const takeProfit = await s.fill('sell', 75, 362_500n, A_DAY, 'take-profit', 190)
    const before = await figures(s)
    expect(before.books.shares).toBe(100 - 75 + 12)
    const res = await s.settle(A_DAY)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 1 }], left: [] })
    expect(booked(s)).toEqual([[A_DAY, 'sell', 75, 362_500n, 190, 'manual', 'take-profit', null], DAY_BUY])
    expect(res.body.fillIds).toHaveLength(1)
    expect(res.body.fillIds[0]).toBeGreaterThan(takeProfit)
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    expect(await s.flags()).toEqual([])
    expect(await figures(s)).toEqual(before)
  })

  it('settles every assumed day up to the given day, also one with nothing filled', async () => {
    const s = await threeDays()
    const before = await figures(s)
    const first = await s.settle(A_DAY)
    expect(first.body).toMatchObject({ days: [{ date: FRI, fills: 1 }, { date: A_DAY, fills: 1 }], left: [] })
    expect(first.body.fillIds).toHaveLength(2)
    // A market-on-close order has no price of its own.
    expect(booked(s)).toEqual([FRI_SELL, DAY_BUY])
    expect(s.marks()).toEqual([[FRI, 'assumed'], [A_DAY, 'assumed']])
    expect(await s.flags()).toEqual([[A_NEXT, null]])
    // 12-08 has nothing assumed filled: it gets its mark and no fill.
    expect(await s.settle(A_NEXT)).toEqual({ status: 200, body: { days: [{ date: A_NEXT, fills: 0 }], left: [], fillIds: [], resent: false, delivered: false } })
    expect(s.f.ib.fills).toHaveLength(3)
    expect(s.marks()).toEqual([[FRI, 'assumed'], [A_DAY, 'assumed'], [A_NEXT, 'assumed']])
    expect(await s.flags()).toEqual([])
    expect(await figures(s)).toEqual(before)
  })

  it('leaves a flagged day and names it', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    // No close is stored for the Friday.
    await s.sent(FRI, sellAtClose(10))
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n)
    const before = s.stored()
    // Only a flagged day up to the Friday: nothing is written.
    expect(await s.settle(FRI)).toEqual({ status: 200, body: { days: [], left: [{ date: FRI, flag: 'no-close' }], fillIds: [], resent: false, delivered: false } })
    expect(s.stored()).toEqual(before)
    const res = await s.settle(A_DAY)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 1 }], left: [{ date: FRI, flag: 'no-close' }] })
    expect(booked(s)).toEqual([DAY_BUY])
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    expect(await s.flags()).toEqual([[FRI, 'no-close']])
  })

  it('a second call books nothing', async () => {
    const s = await threeDays()
    expect((await s.settle(A_NEXT)).body.fillIds).toHaveLength(2)
    const after = s.stored()
    expect(await s.settle(A_NEXT)).toEqual(NOTHING)
    expect(s.stored()).toEqual(after)
    expect(s.f.ib.fills).toHaveLength(3)
  })

  it('a run with no assumed day up to the given day answers an empty result', async () => {
    const s = await threeDays()
    const before = s.stored()
    // The day before the Friday: every assumed day is later.
    expect(await s.settle('2026-12-03')).toEqual(NOTHING)
    expect(s.stored()).toEqual(before)
  })

  it('an uncertain take-profit is not booked', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    // The high of $31.80 does not reach the take-profit price of $36.20.
    await s.close(A_DAY, 310_200n, 318_000n)
    expect((await s.settle(A_DAY)).body).toMatchObject({ days: [{ date: A_DAY, fills: 1 }], left: [] })
    expect(booked(s)).toEqual([DAY_BUY])
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    expect((await s.books()).shares).toBe(112)
  })

  it('two rows of the same price and share count are booked each with its own order', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, [order('buy', 'loc', 'average', 314_000n, 5), order('buy', 'loc', 'ladder', 314_000n, 5)])
    await s.close(A_DAY, 310_200n)
    expect((await s.settle(A_DAY)).body).toMatchObject({ days: [{ date: A_DAY, fills: 2 }] })
    expect(booked(s).map((f) => [f[2], f[6], f[7]])).toEqual([[5, 'average', 314_000n], [5, 'ladder', 314_000n]])
  })

  it('settling an assumed sell-out opens the next cycle', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    // The close of $34.50 with a high of $35.00 fills both sells: 7 at the limit of $34.00 and 3 at the close.
    await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
    await s.close(A_DAY, 345_000n, 350_000n)
    expect(s.f.ib.cycles).toHaveLength(1)
    const res = await acceptEnd((a) => s.settle(A_DAY, a))
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 2 }], left: [] })
    expect(booked(s)).toEqual([
      [A_DAY, 'sell', 7, 340_000n, fee(340_000n, 7), 'assumed', 'take-profit', 340_000n],
      [A_DAY, 'sell', 3, 345_000n, fee(345_000n, 3), 'assumed', 'quarter', 310_000n],
    ])
    // The cycle is sold out by booked fills now: the next one opens on its end morning, and its pool comes from those fills.
    const cash = 1_000_000 - 30_000 + 23_800 - fee(340_000n, 7) + 10_350 - fee(345_000n, 3)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: A_NEXT, openFillId: res.body.fillIds[1], poolCents: 1_000_000, surplusCents: cash - 1_000_000 })
    expect(await s.books()).toMatchObject({ shares: 0, cashCents: 1_000_000 })
  })

  it('all or nothing: when the second day\'s fill cannot be stored, the first day is not settled either', async () => {
    const s = await threeDays()
    const repo = s.f.repos.ibSettledDayRepo
    const calls: string[] = []
    const { settle, mark } = repo
    const { insert } = s.f.repos.ibFillRepo
    repo.mark = async (...a) => { calls.push('mark'); return mark(...a) }
    s.f.repos.ibFillRepo.insert = async (...a) => { calls.push('insert'); return insert(...a) }
    // The fake refuses the second fill, as the database would refuse a row it cannot store.
    repo.settle = async (runId, record, days, fills) => {
      calls.push(`settle ${days.map((d) => `${d.tradeDate}:${d.how}`).join(' ')} with ${fills.map((f) => f.filledOn).join(' ')}`)
      return settle(runId, record, days, fills.map((f, n) => (n === 1 ? { ...f, runId: runId + 1 } : f)))
    }
    const before = s.stored()
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await s.app.request(`/api/ib/runs/${s.runId}/assumed`, { method: 'POST', headers: { ...json, ...s.auth }, body: JSON.stringify({ through: A_DAY }) })
      expect(res.status).toBe(500)
      expect(errors.mock.calls).toHaveLength(1)
    } finally {
      errors.mockRestore()
    }
    // Both days went to the store in one call, and nothing of either day is stored.
    expect(calls).toEqual([`settle ${FRI}:assumed ${A_DAY}:assumed with ${FRI} ${A_DAY}`])
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[FRI, null], [A_DAY, null], [A_NEXT, null]])
  })

  it('a day whose assumed sell a later booked sell only fits with a still later assumed buy cannot be settled alone', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(FRI, sellAtClose(75))
    await s.close(FRI, 312_000n)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await s.close(A_DAY, 310_200n)
    await s.fill('sell', 28, 320_000n, A_NEXT, 'quarter')
    expect(await s.flags()).toEqual([[FRI, null], [A_DAY, null]])
    const before = await figures(s)
    expect(before.books.shares).toBe(100 - 75 + 12 - 28)
    // With the Friday booked alone, the booked entries would be 100 - 75 - 28: the sell of 12-08 rests on the buy still assumed for 12-07.
    const stored = s.stored()
    expect(await s.settle(FRI)).toEqual(refused('ib-settle-with-later'))
    expect(s.stored()).toEqual(stored)
    expect((await s.settle(A_DAY)).body).toMatchObject({ days: [{ date: FRI, fills: 1 }, { date: A_DAY, fills: 1 }], left: [] })
    expect(s.marks()).toEqual([[FRI, 'assumed'], [A_DAY, 'assumed']])
    expect(await figures(s)).toEqual(before)
  })

  it('a malformed day is refused', async () => {
    const s = await threeDays()
    const before = s.stored()
    for (const through of ['2026-12-7', '2026-02-30', 20261207, null, undefined, '']) {
      expect([through, await s.settle(through)]).toEqual([through, refused('invalid-date')])
    }
    // A body that is not an object names no day.
    for (const body of [[A_DAY], A_DAY, 7]) {
      expect(await s.req('POST', `/api/ib/runs/${s.runId}/assumed`, body)).toEqual(refused('invalid-date'))
    }
    expect(s.stored()).toEqual(before)
  })

  it('an unknown run is not found', async () => {
    const s = await threeDays()
    const before = s.stored()
    for (const id of [s.runId + 1, 'x']) {
      expect(await s.req('POST', `/api/ib/runs/${id}/assumed`, { through: A_DAY })).toEqual({ status: 404, body: { error: 'not found' } })
    }
    expect(s.stored()).toEqual(before)
  })
})
