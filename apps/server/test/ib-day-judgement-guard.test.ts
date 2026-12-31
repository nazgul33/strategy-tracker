import { describe, expect, it, spyOn } from 'bun:test'
import type { IbOrder, IbPriceSplit } from '@st/strategies/infinite-buying'
import { judgeDay, type DayJudged } from '../src/domain/ib/day-judgement'
import type { PriorClose } from '../src/domain/ib/candle-check'
import type { DayBar } from '../src/domain/repo-types'
import { order } from './ib-assumed-fixture'
import { nyAt } from './ib-candles-fixture'
import { storedDayOfRows, type SentRow } from './ib-judge-fixture'

const DAY = '2026-12-07'
const TP = 521_000n
const tp: IbOrder = order('sell', 'limit', 'take-profit', TP, 10)
const main = order('buy', 'loc', 'main', 480_000n, 12)
const row = (hhmm: string): SentRow => ({ id: 1, sentAt: nyAt(DAY, hhmm), cycleSeq: 1, orders: [main, tp] })
const bar = (hhmm: string, high: bigint, close: bigint = high, session: DayBar['session'] = 'regular'): DayBar =>
  ({ startAt: nyAt(DAY, hhmm), tradeDate: DAY, session, high, close })
const split = (effectiveOn: string, ratioNum: number, ratioDen: number, adjusted: boolean): IbPriceSplit => ({ effectiveOn, ratioNum, ratioDen, adjusted, denied: false })

/** Judges the day with `console.log` spied (a drop writes its line) and answers the judgement and the lines. */
function judged(ticker: string, rows: SentRow[], bars: DayBar[], stored: { close: bigint; high: bigint | null } | undefined, o: { splits?: IbPriceSplit[]; before?: PriorClose | null } = {}): { j: DayJudged; lines: string[] } {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  try {
    const j = judgeDay({ date: DAY, day: storedDayOfRows(DAY, rows), bars, stored, priceSplits: o.splits ?? [], ticker, before: o.before ?? null })
    return { j, lines: log.mock.calls.map((c) => String(c[0])) }
  } finally {
    log.mockRestore()
  }
}

describe('judgeDay does not use candles that disagree with the stored prices', () => {
  it('201.13: a 10× day is judged by the daily high when it reaches the price (as a day with no candle), else uncertain', () => {
    const stored = { close: 480_000n, high: TP }
    const tenfold = [bar('10:00', 5_210_000n, 4_800_000n)]
    const early = judged('IBG1', [row('04:30')], tenfold, stored)
    expect(early.j.judgement).toEqual({ order: tp, outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
    expect(early.j.candles).toBe('dropped')
    expect(early.lines).toEqual(["[ib-candles] dropped IBG1 2026-12-07 (high): stored high 52.1000, regular candles' high 521.0000; judged without candles"])
    // Judged as a day with no candle: the engine then reads the daily high whatever the row's time.
    const late = judged('IBG1', [row('11:00')], tenfold, stored)
    expect(late.j.judgement).toEqual({ order: tp, outcome: 'filled', place: 'before-close', seen: { by: 'day-high' } })
    expect(late.j.candles).toBe('dropped')
    const low = judged('IBG1', [row('11:00')], tenfold, { close: 480_000n, high: 510_000n })
    expect(low.j.judgement).toEqual({ order: tp, outcome: 'uncertain', place: null, seen: null })
    expect(low.j.candles).toBe('dropped')
  })

  it('an agreeing day is judged by its candles as before; no candle: none', () => {
    const stored = { close: 480_000n, high: 525_000n }
    const used = judged('IBG2', [row('11:00')], [bar('12:00', TP, 500_000n)], stored)
    expect(used.j.judgement).toEqual({ order: tp, outcome: 'filled', place: 'before-close', seen: { by: 'candle', startAt: nyAt(DAY, '12:00'), session: 'regular' } })
    expect(used.j.candles).toBe('used')
    expect(used.lines).toEqual([])
    const none = judged('IBG2', [row('11:00')], [], stored)
    expect(none.j.candles).toBe('none')
    expect(none.lines).toEqual([])
  })

  it('a stored high below the close: A is skipped, C drops a 10× day', () => {
    const { j, lines } = judged('IBG3', [row('11:00')], [bar('10:00', 5_210_000n, 4_800_000n)], { close: 480_000n, high: 470_000n })
    expect(j.candles).toBe('dropped')
    expect(lines).toEqual(["[ib-candles] dropped IBG3 2026-12-07 (terms): stored close 48.0000, a candle's close 480.0000; judged without candles"])
  })

  it('a 2-for-1 recorded after the day: candles and close stored halved agree', () => {
    const splits = [split('2026-12-09', 2, 1, true)]
    const { j, lines } = judged('IBG4', [row('04:30')], [bar('10:00', 260_500n, 240_000n)], { close: 240_000n, high: 262_500n }, { splits })
    expect(j.judgement).toMatchObject({ outcome: 'filled', seen: { by: 'candle', session: 'regular' } })
    expect(j.candles).toBe('used')
    expect(lines).toEqual([])
  })

  it('an owner\'s 1-for-10 dated the day converts the previous close: a candle in the new terms is used', () => {
    const before: PriorClose = { date: '2026-12-04', close: 48_000n }
    const candle = [bar('10:00', TP, 500_000n)]
    const converted = judged('IBG5', [row('04:30')], candle, undefined, { splits: [split(DAY, 1, 10, false)], before })
    expect(converted.j.judgement).toMatchObject({ outcome: 'filled', seen: { by: 'candle', session: 'regular' } })
    expect(converted.j.candles).toBe('used')
    const plain = judged('IBG6', [row('04:30')], candle, undefined, { before })
    expect(plain.j.candles).toBe('dropped')
    expect(plain.lines).toEqual(["[ib-candles] dropped IBG6 2026-12-07 (before): previous close of 2026-12-04 4.8000, a candle's close 50.0000; judged without candles"])
  })
})
