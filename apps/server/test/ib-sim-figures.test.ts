import { expect, test } from 'bun:test'
import type { ISODate } from '@st/core'
import type { IbCycleRow, IbFillRow } from '../src/domain/ib/repo-types'
import { simFigures } from '../src/sim/ib-sim-figures'
import type { IbSimDayRecord, IbSimResult } from '../src/sim/ib-sim-types'
import type { SimCandleSize } from '../src/sim/ib-sim-prices'
import { COST_PPM } from './ib-sim-fixture'

const [D1, D2, D3, D4, D5] = ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05'] as ISODate[]
const START_POOL = 100_000

const cycleRow = (seq: number, startDate: ISODate, surplusCents: number, openFillId: number): IbCycleRow => ({
  id: seq, runId: 0, seq, startDate, poolCents: 100_000, surplusCents, splits: 20, volatilityPpm: 100_000, costPpm: COST_PPM, openFillId, createdAt: '',
})
const fill = (id: number, side: 'buy' | 'sell', shares: number, price: bigint, fee: number, filledOn: ISODate): IbFillRow => ({
  id, runId: 0, side, shares, price, fee, filledOn, source: 'assumed', orderKind: null, orderPrice: null, dayPart: 'close', createdAt: '',
})
const day = (
  date: ISODate, cycleSeq: number, kind: IbSimDayRecord['kind'], t: string, close: bigint | null, shares: number, cashCents: number, candles: SimCandleSize = 'none',
): IbSimDayRecord => ({
  date, cycleSeq, kind, reverseDay: 0, t, refPrice: null, refSource: null, candles, close, filled: { bought: 0, sold: 0, takeProfit: null },
  shares, avg: null, cashCents, flag: null, stateJson: '', ordersJson: '', explainJson: '', assumedJson: null, assumedExplainJson: '[]',
})

/**
 * Cycle 1 (pool 1000.00): buys 10 at 10.00, sells 10 at 12.00 with a fee of 0.08: gross 20.00, realized 19.92.
 * Cycle 2 (pool 1000.00, surplus 20.00): buys 5 at 10.00 with a fee of 0.03 and stays open.
 */
const result = (over: Partial<IbSimResult> = {}): IbSimResult => ({
  firstDay: D1,
  lastDay: D5,
  days: [
    day(D1, 1, 'first-buy', '1.000', 80_000n, 10, 90_000),
    day(D2, 1, 'second-half', '9.412', 120_000n, 0, 101_992, '1h'),
    day(D3, 2, 'first-buy', '10.001', 100_000n, 5, 94_997, '30m'),
    day(D4, 2, 'reverse', '9.412', 20_060n, 5, 94_997, '30m'),
    day(D5, 2, 'reverse', '9.999', null, 5, 94_997),
  ],
  cycles: [cycleRow(1, D1, 0, 0), cycleRow(2, D3, 2_000, 2)],
  fills: [fill(1, 'buy', 10, 100_000n, 0, D1), fill(2, 'sell', 10, 120_000n, 8, D2), fill(3, 'buy', 5, 100_000n, 3, D3)],
  stop: null,
  ...over,
})

test('an ended cycle\'s result is its realized amount and its end is its last day', () => {
  const [c1] = simFigures(result(), START_POOL).cycles
  expect(c1).toMatchObject({ seq: 1, startDate: D1, endDate: D2, days: 2, ended: true, resultCents: 1_992, feesCents: 8, poolCents: 100_000, surplusCents: 0 })
  expect(c1!.splits).toBe(20)
  expect(c1!.volatilityPpm).toBe(100_000)
  expect(c1!.costPpm).toBe(COST_PPM)
})

test('the open cycle is valued at the last close, less its pool', () => {
  const { cycles, figures } = simFigures(result(), START_POOL)
  expect(cycles[1]).toMatchObject({ seq: 2, startDate: D3, endDate: null, days: 3, ended: false, feesCents: 3, surplusCents: 2_000 })
  // cash 94997 + 5 shares at 2.006 (1003) - pool 100000
  expect(cycles[1]!.resultCents).toBe(-4_000)
  expect(figures.cycles).toBe(2)
  expect(figures.cyclesEnded).toBe(1)
  expect(figures.days).toBe(5)
  expect(figures.feesCents).toBe(11)
  expect(figures.reverseDays).toBe(2)
  expect(cycles[1]!.reverseDays).toBe(2)
  expect(cycles[0]!.reverseDays).toBe(0)
})

test('the end value counts the last cycle\'s surplus', () => {
  const { figures } = simFigures(result(), START_POOL)
  // cash 94997 + surplus 2000 + 1003 at the last close (the last day has none)
  expect(figures.endValueCents).toBe(98_000)
  expect(figures.resultCents).toBe(-2_000)
})

test('the deepest loss is the lowest day value under the pool, with its day; none when no day was under it', () => {
  const { figures } = simFigures(result(), START_POOL)
  // day 1: 90000 + 0 + 8000 = 98000; day 4: 94997 + 2000 + 1003 = 98000, the same: the earlier day stays
  expect(figures.deepestLossCents).toBe(-2_000)
  expect(figures.deepestLossOn).toBe(D1)

  const none = simFigures(result(), 90_000).figures
  expect(none.deepestLossCents).toBeNull()
  expect(none.deepestLossOn).toBeNull()
})

test('a sim that stopped for no-funds has every cycle ended', () => {
  const { cycles, figures } = simFigures(result({ stop: { reason: 'no-funds', on: D5 } }), START_POOL)
  expect(cycles[1]).toMatchObject({ ended: true, endDate: D5, resultCents: -3 })
  expect(figures.cyclesEnded).toBe(2)
  expect(figures.endValueCents).toBe(98_000)
})

test('a last cycle that sells out on `to` counts as ended with its realized result', () => {
  // Cycle 2 buys 5 at 10.00 (fee 0.03) on D3 and sells all 5 at 12.00 (fee 0.04) on D5, the last day: gross 10.00 less the fees 0.03 and 0.04 is 9.93
  const sold = result({
    days: [
      day(D1, 1, 'first-buy', '1.000', 80_000n, 10, 90_000),
      day(D2, 1, 'second-half', '9.412', 120_000n, 0, 101_992, '1h'),
      day(D3, 2, 'first-buy', '10.001', 100_000n, 5, 94_997, '30m'),
      day(D4, 2, 'second-half', '9.412', 120_000n, 5, 94_997, '30m'),
      day(D5, 2, 'second-half', '9.999', 120_000n, 0, 100_993, '30m'),
    ],
    fills: [...result().fills, fill(4, 'sell', 5, 120_000n, 4, D5)],
  })
  const { cycles, figures } = simFigures(sold, START_POOL)
  expect(cycles[1]).toMatchObject({ seq: 2, endDate: D5, days: 3, ended: true, feesCents: 7, resultCents: 993 })
  expect(figures.cycles).toBe(2)
  expect(figures.cyclesEnded).toBe(figures.cycles)
})

test('highest T is the greatest of the days\' t, compared as numbers (9.412 under 10.001)', () => {
  const { cycles } = simFigures(result(), START_POOL)
  expect(cycles[0]!.highestT).toBe('9.412')
  expect(cycles[1]!.highestT).toBe('10.001')
})

test('first30mDay is the first 30-minute day; null when none had one', () => {
  expect(simFigures(result(), START_POOL).figures.first30mDay).toBe(D3)
  const r = result()
  const none = result({ days: r.days.map((d) => ({ ...d, candles: d.candles === '30m' ? '1h' : d.candles })) })
  expect(simFigures(none, START_POOL).figures.first30mDay).toBeNull()
})
