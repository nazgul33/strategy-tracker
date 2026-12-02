import { describe, expect, it } from 'bun:test'
import { ibBooks } from '@st/strategies/infinite-buying'
import { ASSUMED_FILL_ID_BASE } from '../src/domain/ib/assumed'
import { sliceOf, writeSliceOf } from '../src/domain/ib/slice'
import { openDays } from '../src/domain/ib/view'
import { A_DAY, A_START, A_TICKER, DAY_ORDERS, assumedOf, assumedRun, latestCycle, order } from './ib-assumed-fixture'
import { assumedHttp, fillBody, SETTLE_FIRST, WED_AM } from './ib-assumed-http-fixture'
import { candlesKit } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

// DAY_ORDERS: the main buy of 12 at 31.40 and a take-profit limit sell of 75 at 36.20. The day itself is Wednesday 2026-12-09.
const WED = '2026-12-09'
const TUE = '2026-12-08'
const THU = '2026-12-10'
const REACHED = 363_000n
/** 75 shares at $36.20 in cents. */
const SALE_CENTS = 271_500

async function setup() {
  const f = makeFakes()
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, A_START)
  await k.sentAt(WED, '04:30', DAY_ORDERS)
  k.candle(WED, '10:00', 'regular', REACHED)
  return { f, runId, ...k }
}
type Setup = Awaited<ReturnType<typeof setup>>

const booksOf = async (s: Setup) => {
  const p = await s.partsAt(WED)
  const slice = sliceOf(p, latestCycle(p))
  return ibBooks(slice.cycle, slice.fills, slice.corrections)
}

describe('the books count the early take-profit', () => {
  it('the slice holds the early fill: the shares are the morning\'s less the order\'s, the cash is up by the sale less its fee', async () => {
    const s = await setup()
    const p = await s.partsAt(WED)
    const early = assumedOf(p).early[0]!
    expect(early.why).toBe('assumed')
    const slice = sliceOf(p, latestCycle(p))
    expect(slice.fills.at(-1)).toEqual(early.fill!)
    const books = await booksOf(s)
    expect(books.shares).toBe(25)
    // The $10,000 pool less the 100 shares at $31.50.
    expect(books.cashCents).toBe(1_000_000 - 315_000 + SALE_CENTS - early.fill!.feeCents)
    // The same day without the candle: the booked books alone.
    s.f.bars.rows.length = 0
    const alone = await booksOf(s)
    expect(alone.shares).toBe(100)
    expect(books.cashCents - alone.cashCents).toBe(SALE_CENTS - early.fill!.feeCents)
  })

  it('an early day is not an open day', async () => {
    const s = await setup()
    expect(openDays(assumedOf(await s.partsAt(WED)))).toBe(0)
  })

  it('misfit: a sell typed for an earlier day since the orders went out leaves too few shares; nothing is assumed and the books are the booked ones', async () => {
    const s = await setup()
    await s.fill('sell', 50, 330_000n, TUE)
    const p = await s.partsAt(WED)
    expect(assumedOf(p).early).toMatchObject([{ date: WED, why: 'misfit', fill: null, place: 'before-close', order: DAY_ORDERS[3] }])
    expect(sliceOf(p, latestCycle(p)).fills).toHaveLength(2)
    expect((await booksOf(s)).shares).toBe(50)
  })

  it('an early fill never makes an assumed day give way: the day stays counted and the early day is the misfit', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', [order('sell', 'moc', 'quarter', null, 60)])
    await s.close(A_DAY, 310_200n, 318_000n)
    const a = assumedOf(await s.partsAt(WED))
    expect(a.days).toMatchObject([{ date: A_DAY, flag: null, open: true, fills: [{ side: 'sell', shares: 60 }] }])
    expect(a.early).toMatchObject([{ date: WED, why: 'misfit', fill: null }])
  })

  it('the early fills are numbered after those of the assumed days', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', [order('buy', 'moc', 'main', null, 5)])
    await s.close(A_DAY, 310_200n, 318_000n)
    const a = assumedOf(await s.partsAt(WED))
    expect(a.days[0]!.fills.map((f) => f.id)).toEqual([ASSUMED_FILL_ID_BASE])
    expect(a.early[0]!.fill!.id).toBe(ASSUMED_FILL_ID_BASE + 1)
  })

  it('writeSliceOf adds the early fills of the days before the day written, never that day\'s', async () => {
    const s = await setup()
    const p = await s.partsAt(WED)
    const cycle = latestCycle(p)
    expect(writeSliceOf(p, p, cycle, WED).fills).toHaveLength(1)
    const later = writeSliceOf(p, p, cycle, THU).fills
    expect(later.map((f) => [f.side, f.shares])).toEqual([['buy', 100], ['sell', 75]])
  })
})

describe('a write that holds only with the early take-profit', () => {
  // Yesterday's orders were sent and its close is not stored; a candle of yesterday reached the take-profit. 100 shares cost $3,150: $6,850 is left.
  async function yesterday() {
    const s = await assumedHttp(WED_AM)
    const k = candlesKit(s.f, s.runId, A_TICKER)
    await s.hold(100)
    await k.sentAt(TUE, '04:30', DAY_ORDERS)
    k.candle(TUE, '10:00', 'regular', REACHED)
    return s
  }

  it('is refused with ib-settle-first and accepted once the take-profit fill itself is typed', async () => {
    const s = await yesterday()
    expect(assumedOf(await s.partsAt(WED)).early).toMatchObject([{ date: TUE, why: 'assumed' }])
    // 200 shares at $35.00 cost $7,000: more than the cash the booked fills leave, less than it plus the sale.
    const buy = fillBody('buy', 200, '35', WED, 'main')
    const before = s.stored()
    expect(await s.addFill(buy)).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect((await s.addFill(fillBody('sell', 75, '36.20', TUE, 'take-profit'))).status).toBe(201)
    expect(assumedOf(await s.partsAt(WED)).early).toMatchObject([{ date: TUE, why: 'booked', fill: null }])
    expect((await s.addFill(buy)).status).toBe(201)
  })

  it('a buy the booked fills alone hold is accepted', async () => {
    const s = await yesterday()
    expect((await s.addFill(fillBody('buy', 100, '35', WED, 'main'))).status).toBe(201)
  })
})
