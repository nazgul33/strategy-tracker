import { describe, expect, it } from 'bun:test'
import { ibBooks, type IbFill } from '@st/strategies/infinite-buying'
import { assumedFillOrders, ASSUMED_FILL_ID_BASE } from '../src/domain/ib/assumed'
import { sliceOf } from '../src/domain/ib/slice'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, assumedOf, assumedRun, latestCycle, order } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

// DAY_ORDERS: the main buy of 12 at 31.40 and a take-profit limit sell of 75 at 36.20. Monday closes at 31.02, high 31.80: the buy fills, the sell is not reached.
const TP_PRICE = 362_000n
const REACHED = 363_000n

async function setup() {
  const f = makeFakes()
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, '2026-12-01')
  await k.close(A_DAY, 310_200n, 318_000n)
  return { f, runId, ...k }
}
type Setup = Awaited<ReturnType<typeof setup>>

const dayOf = async (s: Setup) => assumedOf(await s.partsAt(A_NEXT)).days[0]!
const takeProfitRow = (day: Awaited<ReturnType<typeof dayOf>>) => day.rows.find((r) => r.order.kind === 'take-profit')!
const booksOf = async (s: Setup) => {
  const p = await s.partsAt(A_NEXT)
  const slice = sliceOf(p, latestCycle(p))
  return ibBooks(slice.cycle, slice.fills, slice.corrections)
}
/** The books of the booked holding, the buy of the day and the take-profit sale, in the order given. */
function booksIn(p: Awaited<ReturnType<Setup['partsAt']>>, sequence: 'buy-first' | 'sell-first') {
  const slice = sliceOf(p, latestCycle(p))
  const held = slice.fills[0]!
  const buy = slice.fills.find((f) => f.side === 'buy' && f.id >= ASSUMED_FILL_ID_BASE)!
  const sell = slice.fills.find((f) => f.side === 'sell')!
  const at = (f: IbFill, id: number): IbFill => ({ ...f, id, place: 'close' })
  const day = sequence === 'buy-first' ? [at(buy, 1_000_001), at(sell, 1_000_002)] : [at(sell, 1_000_001), at(buy, 1_000_002)]
  return ibBooks(slice.cycle, [held, ...day], slice.corrections)
}

describe('an assumed day judges its take-profit by the candles', () => {
  it('(a) reached only by an after-hours candle: filled after the close, counted after the close fills', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    s.candle(A_DAY, '10:00', 'regular', 318_000n)
    s.candle(A_DAY, '17:30', 'post', REACHED)
    const day = await dayOf(s)
    expect(takeProfitRow(day)).toMatchObject({
      outcome: 'filled', fillPrice: TP_PRICE, place: 'after-close', seen: { by: 'candle', startAt: nyAt(A_DAY, '17:30'), session: 'post' },
    })
    expect(day.fills.map((f) => [f.side, f.shares, f.place])).toEqual([['buy', 12, 'close'], ['sell', 75, 'after-close']])
    expect(assumedFillOrders(day).map((x) => x.order.kind)).toEqual(['main', 'take-profit'])
    const p = await s.partsAt(A_NEXT)
    expect(await booksOf(s)).toEqual(booksIn(p, 'buy-first'))
    expect(await booksOf(s)).not.toEqual(booksIn(p, 'sell-first'))
    expect((await booksOf(s)).shares).toBe(37)
  })

  it('(b) reached by a pre-market candle: filled before the close, counted first', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    s.candle(A_DAY, '08:00', 'pre', REACHED)
    const day = await dayOf(s)
    expect(takeProfitRow(day)).toMatchObject({ outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: nyAt(A_DAY, '08:00'), session: 'pre' } })
    expect(day.fills.map((f) => [f.side, f.shares, f.place])).toEqual([['sell', 75, 'before-close'], ['buy', 12, 'close']])
    expect(assumedFillOrders(day).map((x) => x.order.kind)).toEqual(['take-profit', 'main'])
    expect(await booksOf(s)).toEqual(booksIn(await s.partsAt(A_NEXT), 'sell-first'))
  })

  it('(c) two sent rows, the first one\'s price reached before the second was written: the first row\'s take-profit is the day\'s', async () => {
    const s = await setup()
    const resent = [order('buy', 'loc', 'main', 314_000n, 12), order('buy', 'loc', 'average', 305_500n, 12), order('sell', 'limit', 'take-profit', 350_000n, 75)]
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    await s.sentAt(A_DAY, '11:10', resent, { kind: 'resend' })
    await s.close(A_DAY, 310_200n, REACHED)
    s.candle(A_DAY, '10:00', 'regular', REACHED)
    const day = await dayOf(s)
    expect(day.rows.map((r) => [r.order.kind, r.order.price, r.outcome])).toEqual([
      ['main', 314_000n, 'filled'], ['average', 305_500n, 'not-filled'], ['take-profit', TP_PRICE, 'filled'],
    ])
    expect(takeProfitRow(day)).toMatchObject({ place: 'before-close', fillPrice: TP_PRICE, seen: { by: 'candle', startAt: nyAt(A_DAY, '10:00'), session: 'regular' } })
    expect(day.fills.map((f) => [f.side, f.price, f.place])).toEqual([['sell', TP_PRICE, 'before-close'], ['buy', 310_200n, 'close']])
  })

  it('(c) the second row\'s own price reached after it was written: filled at the second row\'s price', async () => {
    const s = await setup()
    const resent = [order('sell', 'limit', 'take-profit', 350_000n, 75)]
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    await s.sentAt(A_DAY, '11:10', resent, { kind: 'resend' })
    s.candle(A_DAY, '10:00', 'regular', 340_000n)
    s.candle(A_DAY, '11:30', 'regular', 351_000n)
    await s.close(A_DAY, 310_200n, 351_000n)
    expect(takeProfitRow(await dayOf(s))).toMatchObject({ order: { price: 350_000n }, outcome: 'filled', fillPrice: 350_000n, place: 'before-close' })
  })

  it('(d) a booked take-profit fill stands in for the order whatever the candles say', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    s.candle(A_DAY, '17:30', 'post', REACHED)
    await s.fill('sell', 75, 362_500n, A_DAY, 'take-profit')
    const day = await dayOf(s)
    expect(takeProfitRow(day)).toEqual({ order: DAY_ORDERS[3]!, outcome: 'booked', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false })
    expect(day.fills.map((f) => f.side)).toEqual(['buy'])
  })

  it('(e) candles of the pre-market only and a daily high that reached the price: filled, seen in the day\'s high', async () => {
    const s = await setup()
    await s.close(A_DAY, 310_200n, REACHED)
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    s.candle(A_DAY, '04:00', 'pre', 311_000n)
    s.candle(A_DAY, '04:30', 'pre', 312_000n)
    expect(takeProfitRow(await dayOf(s))).toMatchObject({ outcome: 'filled', fillPrice: TP_PRICE, place: 'before-close', seen: { by: 'day-high' } })
  })

  it('(f) no candles: today\'s result, uncertain under a high that did not reach it and filled over one that did', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    expect(takeProfitRow(await dayOf(s))).toMatchObject({ outcome: 'uncertain', place: null, seen: null })
    await s.close(A_DAY, 310_200n, REACHED)
    expect(takeProfitRow(await dayOf(s))).toMatchObject({ outcome: 'filled', fillPrice: TP_PRICE, place: 'before-close', seen: { by: 'day-high' } })
  })

  it('candles that never reached the price leave it uncertain, with nothing seen', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    s.candle(A_DAY, '10:00', 'regular', 318_000n)
    s.candle(A_DAY, '17:30', 'post', TP_PRICE - 1n)
    const day = await dayOf(s)
    expect(takeProfitRow(day)).toMatchObject({ outcome: 'uncertain', place: null, seen: null })
    expect(day.open).toBe(true)
    expect(day.fills.map((f) => f.side)).toEqual(['buy'])
  })

  it('an unreadable row between two rows is not a row of another cycle: it closes the window before it', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS, { cycleSeq: 1 })
    await s.sentAt(A_DAY, '09:00', 'not json', { kind: 'resend', cycleSeq: null })
    await s.sentAt(A_DAY, '11:10', [order('sell', 'limit', 'take-profit', 350_000n, 75)], { kind: 'resend', cycleSeq: 1 })
    await s.close(A_DAY, 310_200n, REACHED)
    s.candle(A_DAY, '10:00', 'regular', REACHED)
    expect(takeProfitRow(await dayOf(s))).toMatchObject({ order: { price: 350_000n }, outcome: 'uncertain' })
  })

  it('a candle of the next assumed day that reaches the price does not fill this day\'s take-profit, and the books do not count the sale', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    // The next day: its own take-profit at 40.00 is not reached, but its 10:00 candle reaches 36.20, the price of the first day's take-profit.
    await s.sentAt(A_NEXT, '04:30', [DAY_ORDERS[0]!, order('sell', 'limit', 'take-profit', 400_000n, 75)])
    await s.close(A_NEXT, 310_000n, REACHED)
    s.candle(A_NEXT, '10:00', 'regular', REACHED)
    const p = await s.partsAt('2026-12-09')
    const days = assumedOf(p).days
    expect(days.map((d) => d.date)).toEqual([A_DAY, A_NEXT])
    for (const day of days) {
      expect(takeProfitRow(day)).toMatchObject({ outcome: 'uncertain', place: null, seen: null })
      expect(day.fills.map((f) => f.side)).toEqual(['buy'])
    }
    const slice = sliceOf(p, latestCycle(p))
    expect(ibBooks(slice.cycle, slice.fills, slice.corrections).shares).toBe(124)
  })

  it('a booked take-profit fill stands in for the earlier row\'s reached take-profit, which is the judged order; the other rows are the newest row\'s', async () => {
    const s = await setup()
    const resent = [order('buy', 'loc', 'main', 314_000n, 12), order('buy', 'loc', 'average', 305_500n, 12), order('sell', 'limit', 'take-profit', 350_000n, 75)]
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    await s.sentAt(A_DAY, '11:10', resent, { kind: 'resend' })
    await s.close(A_DAY, 310_200n, REACHED)
    s.candle(A_DAY, '10:00', 'regular', REACHED)
    await s.fill('sell', 75, 362_500n, A_DAY, 'take-profit')
    const day = await dayOf(s)
    expect(day.rows.map((r) => [r.order.kind, r.order.price, r.outcome])).toEqual([
      ['main', 314_000n, 'filled'], ['average', 305_500n, 'not-filled'], ['take-profit', TP_PRICE, 'booked'],
    ])
    expect(takeProfitRow(day)).toMatchObject({ fillPrice: null, feeCents: null, place: null, seen: null })
    expect(day.fills.map((f) => [f.side, f.shares])).toEqual([['buy', 12]])
  })

  it('a day whose newest row cannot be read is flagged bad-log before any judgement is used', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    await s.sentAt(A_DAY, '11:10', 'not json', { kind: 'resend' })
    s.candle(A_DAY, '10:00', 'regular', REACHED)
    expect(await dayOf(s)).toMatchObject({ flag: 'bad-log', rows: [], fills: [] })
  })
})
