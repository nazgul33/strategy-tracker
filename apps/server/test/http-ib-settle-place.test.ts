import { describe, expect, it } from 'bun:test'
import { A_DAY, DAY_ORDERS, order } from './ib-assumed-fixture'
import { assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'
import { press } from './ib-press-http-fixture'

/** The stored fills after the first, which `hold` seeds: what a settle or a confirm booked. */
const booked = (s: AssumedHttp) => s.f.ib.fills.slice(1).map((f) => [f.orderKind, f.dayPart])
const line = (side: 'buy' | 'sell', shares: number, price: string, orderKind: string, extra: object = {}) => ({ side, shares, price, orderKind, ...extra })

/** 100 shares held; Monday's close is $31.02 with a high of $36.50: the take-profit sell of 75 at $36.20 and the main buy of 12 both fill. */
async function monday(type: 'normal' | 'loc' = 'normal') {
  const s = await assumedHttp()
  await s.hold(100)
  s.f.ib.runs.find((r) => r.id === s.runId)!.takeProfitType = type
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 365_000n)
  return s
}

describe('IB "Filled as assumed" stores the place of each assumed fill', () => {
  it('a take-profit reached in the regular session is before the close, the close fills are at it', async () => {
    const s = await monday()
    const res = await s.settle(A_DAY)
    expect(res.status).toBe(200)
    expect(booked(s)).toEqual([['take-profit', 'before-close'], ['main', 'close']])
  })

  it('a day with no take-profit reached stores every fill at the close', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 330_000n)
    await s.settle(A_DAY)
    expect(booked(s)).toEqual([['main', 'close']])
  })
})

describe('IB "Edit and book" stores the place of each line', () => {
  it('a take-profit line is before the close, a line with afterClose is after it and is stored after the other lines', async () => {
    const s = await monday()
    const res = await s.settleByHand(A_DAY, [line('sell', 75, '36.2', 'take-profit', { afterClose: true }), line('buy', 12, '31.02', 'main')])
    expect(res.status).toBe(201)
    expect(booked(s)).toEqual([['main', 'close'], ['take-profit', 'after-close']])
    // The ids come back in the order stored: the main buy first, the take-profit after it.
    expect(res.body.ids[0]).toBeLessThan(res.body.ids[1])
    // Bought first, sold after the close: 112 shares at 31.4486; the sell leaves the average.
    expect((await s.books()).avg).toBe('314486')
  })

  it('without the box the take-profit line is before the close and is stored first', async () => {
    const s = await monday()
    await s.settleByHand(A_DAY, [line('buy', 12, '31.02', 'main'), line('sell', 75, '36.2', 'take-profit')])
    expect(booked(s)).toEqual([['take-profit', 'before-close'], ['main', 'close']])
    expect((await s.books()).avg).toBe('313443')
  })

  it('on a LOC run the take-profit line is at the close whatever the box', async () => {
    const s = await monday('loc')
    await s.settleByHand(A_DAY, [line('sell', 75, '36.2', 'take-profit', { afterClose: true }), line('buy', 12, '31.02', 'main')])
    expect(booked(s)).toEqual([['take-profit', 'close'], ['main', 'close']])
  })
})

describe('IB confirms of screenshot rows store the place', () => {
  const confirmAt = (s: AssumedHttp, pid: number | string) => `/api/ib/runs/${s.runId}/pending/${pid}/confirm`

  it('a take-profit fill the day\'s high reached is stored before the close', async () => {
    const s = await monday()
    const pid = await s.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    expect((await s.req('POST', confirmAt(s, pid), { seen: await s.seenOf(pid) })).status).toBe(201)
    expect(booked(s)).toEqual([['take-profit', 'before-close']])
  })

  it('a take-profit fill read with no order price and a high that did not reach it is before the close too', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 330_000n)
    const pid = await s.pending({ side: 'sell', shares: 75, price: 362_000n })
    expect((await s.req('POST', confirmAt(s, pid), { seen: await s.seenOf(pid) })).status).toBe(201)
    expect(booked(s)).toEqual([['take-profit', 'before-close']])
  })

  it('a take-profit fill of a day not checked yet is before the close on a normal run and at the close on a LOC run', async () => {
    for (const [type, part] of [['normal', 'before-close'], ['loc', 'close']] as const) {
      const s = await assumedHttp()
      await s.hold(100)
      s.f.ib.runs.find((r) => r.id === s.runId)!.takeProfitType = type
      await s.sent(A_DAY, [order('sell', type === 'loc' ? 'loc' : 'limit', 'take-profit', 362_000n, 75)])
      const pid = await s.pending({ side: 'sell', shares: 75, price: 362_000n })
      expect((await s.req('GET', `/api/ib/runs/${s.runId}/pending`)).body[0]).toMatchObject({ label: 'not-checked', order: { kind: 'take-profit' } })
      expect((await s.req('POST', confirmAt(s, pid), { seen: await s.seenOf(pid) })).status).toBe(201)
      expect(booked(s)).toEqual([['take-profit', part]])
    }
  })

  it('the press stores each row with its own place: the take-profit before the close, the buy at it', async () => {
    const s = press(await monday())
    await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    await s.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const res = await s.postAll()
    expect(res.body).toMatchObject({ days: [{ day: A_DAY, status: 'done', booked: 2, refused: [] }] })
    expect(booked(s)).toEqual([['take-profit', 'before-close'], ['main', 'close']])
  })
})
