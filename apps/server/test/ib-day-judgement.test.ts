import { describe, expect, it } from 'bun:test'
import type { IbOrder, IbPriceSplit } from '@st/strategies/infinite-buying'
import { judgeDay } from '../src/domain/ib/day-judgement'
import type { DayBar } from '../src/domain/repo-types'
import { order } from './ib-assumed-fixture'
import { nyAt } from './ib-candles-fixture'
import { storedDayOfRows, type SentRow } from './ib-judge-fixture'

const DAY = '2026-12-07'
const TP = 521_000n
const tp = (price = TP): IbOrder => order('sell', 'limit', 'take-profit', price, 10)
const main = order('buy', 'loc', 'main', 480_000n, 12)
const row = (id: number, hhmm: string, orders: IbOrder[] | null, cycleSeq: number | null = 1, day = DAY, offset = 5): SentRow =>
  ({ id, sentAt: nyAt(day, hhmm, offset), cycleSeq, orders })
const bar = (hhmm: string, session: DayBar['session'], high: bigint, day = DAY, offset = 5, close: bigint = high): DayBar =>
  ({ startAt: nyAt(day, hhmm, offset), tradeDate: day, session, high, close })
const split = (effectiveOn: string, ratioNum: number, ratioDen: number, adjusted: boolean, denied = false): IbPriceSplit => ({ effectiveOn, ratioNum, ratioDen, adjusted, denied })
const judge = (rows: SentRow[], bars: DayBar[], stored: { close: bigint; high: bigint | null } | undefined, priceSplits: IbPriceSplit[] = [], date = DAY) =>
  judgeDay({ date, day: storedDayOfRows(date, rows), bars, stored, priceSplits, ticker: 'TQQQ', before: null })

describe('judgeDay reads a candle in the day\'s own share basis', () => {
  it('a provider\'s split recorded for a later day: the candle is stored adjusted and is read multiplied back', () => {
    // Traded at 52.10, stored halved by the 2-for-1 of 12-09: a high of 26.05.
    const j = judge([row(1, '04:30', [tp()])], [bar('10:00', 'regular', 260_500n)], { close: 250_000n, high: 260_000n }, [split('2026-12-09', 2, 1, true)])
    expect(j.judgement).toEqual({ order: tp(), outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: nyAt(DAY, '10:00'), session: 'regular' } })
    // One myriadth below the traded price is not reaching it.
    expect(judge([row(1, '04:30', [tp()])], [bar('10:00', 'regular', 260_499n)], { close: 250_000n, high: 260_000n }, [split('2026-12-09', 2, 1, true)]).judgement?.outcome).toBe('uncertain')
  })

  it('an owner\'s split after the day: the candle is as traded', () => {
    const splits = [split('2026-12-09', 2, 1, false)]
    expect(judge([row(1, '04:30', [tp()])], [bar('10:00', 'regular', TP)], { close: 500_000n, high: 515_000n }, splits).judgement)
      .toMatchObject({ outcome: 'filled', seen: { by: 'candle', session: 'regular' } })
    expect(judge([row(1, '04:30', [tp()])], [bar('10:00', 'regular', TP - 1n)], { close: 500_000n, high: 515_000n }, splits).judgement?.outcome).toBe('uncertain')
  })

  it('on the day the split is dated, the candles are in the new shares already and are not converted', () => {
    const splits = [split(DAY, 2, 1, true)]
    expect(judge([row(1, '04:30', [tp()])], [bar('10:00', 'regular', TP)], { close: 500_000n, high: 515_000n }, splits).judgement?.outcome).toBe('filled')
    expect(judge([row(1, '04:30', [tp()])], [bar('10:00', 'regular', 260_500n, DAY, 5, 500_000n)], { close: 500_000n, high: 515_000n }, splits).judgement?.outcome).toBe('uncertain')
  })

  it('with no stored close the engine is given no high, and a candle still decides', () => {
    const rows = [row(1, '04:30', [tp()])]
    expect(judge(rows, [bar('17:30', 'post', TP)], undefined).judgement).toMatchObject({ outcome: 'filled', place: 'after-close', seen: { by: 'candle', session: 'post' } })
    // The daily high alone cannot be had: nothing reached, nothing seen.
    expect(judge(rows, [bar('10:00', 'regular', TP - 1n)], undefined).judgement).toEqual({ order: tp(), outcome: 'uncertain', place: null, seen: null })
  })
})

describe('judgeDay maps the sent rows and the daily high', () => {
  it('the rows are taken by id, whatever order they come in: the newest by id decides', () => {
    // 11:30 reaches only the second row's own price (50.00); the first row's price is 52.10.
    const early = row(1, '04:30', [main, tp()])
    const late = row(2, '11:10', [main, tp(500_000n)])
    const candles = [bar('11:30', 'regular', 510_000n)]
    const stored = { close: 480_000n, high: 500_000n }
    for (const rows of [[early, late], [late, early]]) {
      const j = judge(rows, candles, stored)
      expect(j.judgement).toEqual({ order: tp(500_000n), outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: nyAt(DAY, '11:30'), session: 'regular' } })
      expect(j.orders).toEqual([main, tp(500_000n)])
    }
  })

  it('two rows with an equal take-profit are judged from the first row\'s moment', () => {
    // 09:00 reached the price before the 11:10 re-send; the order was at the broker since 04:30.
    const rows = [row(1, '04:30', [main, tp()]), row(2, '11:10', [tp()])]
    const j = judge(rows, [bar('09:00', 'pre', TP)], { close: 480_000n, high: 500_000n })
    expect(j.judgement).toEqual({ order: tp(), outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: nyAt(DAY, '09:00'), session: 'pre' } })
    expect(j.orders).toEqual([tp()])
  })

  it('two rows with different take-profits judge the newest one from the newest row\'s moment', () => {
    // 10:00 reached the new price (50.00) before the 11:10 row sent it, and not the old one (52.10).
    const rows = [row(1, '04:30', [main, tp()]), row(2, '11:10', [main, tp(500_000n)])]
    const j = judge(rows, [bar('10:00', 'regular', 510_000n)], { close: 480_000n, high: 510_000n })
    expect(j.judgement).toEqual({ order: tp(500_000n), outcome: 'uncertain', place: null, seen: null })
    expect(j.orders).toEqual([main, tp(500_000n)])
  })

  it('a newest row with no placed take-profit: no judgement, though an earlier row\'s take-profit was reached', () => {
    const rows = [row(1, '04:30', [main, tp()]), row(2, '11:10', [main])]
    const j = judge(rows, [bar('09:00', 'pre', TP)], { close: 480_000n, high: TP })
    expect(j.judgement).toBeNull()
    expect(j.orders).toEqual([main])
  })

  it('the newest row that cannot be read: no orders and no judgement', () => {
    expect(judge([row(1, '04:30', [tp()]), row(2, '11:10', null)], [bar('10:00', 'regular', TP)], { close: 480_000n, high: 485_000n })).toEqual({ orders: null, judgement: null, candles: 'none' })
    expect(judge([], [], undefined)).toEqual({ orders: null, judgement: null, candles: 'none' })
  })

  it('candles of other days are left out: an earlier day\'s and the next trading day\'s at the same New York time', () => {
    const stored = { close: 480_000n, high: 515_000n }
    expect(judge([row(1, '04:30', [tp()])], [bar('10:00', 'regular', TP, '2026-12-04')], stored).judgement?.outcome).toBe('uncertain')
    // A candle of 12-08 starts after the 12-07 row was written, so without the date it would be in that row's window.
    for (const session of ['pre', 'regular', 'post'] as const) {
      expect(judge([row(1, '04:30', [tp()])], [bar('10:00', session, TP, '2026-12-08')], stored).judgement).toEqual({ order: tp(), outcome: 'uncertain', place: null, seen: null })
    }
    expect(judge([row(1, '04:30', [tp()])], [bar('10:00', 'regular', TP, '2026-12-08'), bar('10:00', 'regular', TP)], stored).judgement)
      .toMatchObject({ outcome: 'filled', seen: { by: 'candle', startAt: nyAt(DAY, '10:00') } })
  })

  it('the daily high decides for a row written before 09:30 when a regular candle did not reach it; the close stands in for a missing high', () => {
    const rows = [row(1, '04:30', [tp()])]
    const regular = [bar('10:00', 'regular', 510_000n)]
    expect(judge(rows, regular, { close: 500_000n, high: TP }).judgement).toEqual({ order: tp(), outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
    // No high stored: the close that reached the price is the high that did, and nothing is said of a high.
    expect(judge(rows, regular, { close: TP + 1n, high: null }).judgement).toEqual({ order: tp(), outcome: 'filled', place: 'before-close', seen: null })
    // A stored high below the close is no high either.
    expect(judge(rows, regular, { close: TP + 1n, high: TP }).judgement).toMatchObject({ outcome: 'filled', seen: null })
    expect(judge(rows, regular, { close: 500_000n, high: 510_000n }).judgement?.outcome).toBe('uncertain')
  })

  it('a rule that needs a row written before 09:30 reads 09:30 New York: winter, summer and a half day', () => {
    const regular = (day: string, offset: number) => [bar('10:00', 'regular', 510_000n, day, offset)]
    const stored = { close: 500_000n, high: TP }
    // Winter time (UTC-5): 09:29 is before the open, 09:30 is not.
    expect(judge([row(1, '09:29', [tp()])], regular(DAY, 5), stored).judgement?.outcome).toBe('filled')
    expect(judge([row(1, '09:30', [tp()])], regular(DAY, 5), stored).judgement?.outcome).toBe('uncertain')
    // Summer time (UTC-4), 2027-07-08: the same wall-clock minutes.
    const summer = '2027-07-08'
    expect(judge([row(1, '09:29', [tp()], 1, summer, 4)], regular(summer, 4), stored, [], summer).judgement?.outcome).toBe('filled')
    expect(judge([row(1, '09:30', [tp()], 1, summer, 4)], regular(summer, 4), stored, [], summer).judgement?.outcome).toBe('uncertain')
    // A half day (the day after Thanksgiving) opens at 09:30 too.
    const half = '2026-11-27'
    expect(judge([row(1, '09:29', [tp()], 1, half)], regular(half, 5), stored, [], half).judgement?.outcome).toBe('filled')
    expect(judge([row(1, '09:30', [tp()], 1, half)], regular(half, 5), stored, [], half).judgement?.outcome).toBe('uncertain')
  })

  it('a row whose cycle cannot be read ends the unbroken series: the take-profit counts from the row after it', () => {
    // 04:30 and 11:10 (cycle 4) with one take-profit, an unreadable row at 09:00 with no cycle between them; 10:00 reached the price.
    const rows = [row(1, '04:30', [tp()], 4), row(2, '09:00', null, null), row(3, '11:10', [tp()], 4)]
    const j = judge(rows, [bar('10:00', 'regular', TP)], { close: 480_000n, high: 515_000n })
    expect(j.judgement).toEqual({ order: tp(), outcome: 'uncertain', place: null, seen: null })
    expect(j.orders).toEqual([tp()])
  })
})
