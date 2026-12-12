import { describe, expect, test } from 'bun:test'
import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { formatT, ibBooks, ibBooksStepper, ibBudgetCents } from '@st/strategies/infinite-buying'
import type { IbCorrection, IbCycleParams, IbFill } from '@st/strategies/infinite-buying'

const cycle: IbCycleParams = { startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0 }
const fill = (id: number, side: 'buy' | 'sell', shares: number, price: bigint, filledOn: ISODate, extra: Partial<IbFill> = {}): IbFill =>
  ({ id, side, shares, price, feeCents: 0, filledOn, ...extra })

const lossStory: IbFill[] = [
  fill(1, 'buy', 100, 100_000n, '2026-12-07'),
  fill(2, 'sell', 50, 80_000n, '2026-12-08'),
  fill(3, 'buy', 10, 80_000n, '2026-12-09'),
]

describe('T in the books walk', () => {
  test('buy-only: T is N × spent / pool exactly and the budget is pool / N, with no fee', () => {
    const b = ibBooks(cycle, [fill(1, 'buy', 99, 100_000n, '2026-12-07')], [], '2026-12-08')
    expect(formatT(b.t)).toBe('9.900')
    expect(b.t.num * 200_000n).toBe(20n * 99_000n * b.t.den)
    expect(b.cashCents).toBe(101_000)
    expect(ibBudgetCents(101_000, b.t, 20)).toBe(10_000)
  })

  test('buy-only with a fee: the fee counts as cash used and the budget stays pool / N', () => {
    const b = ibBooks(cycle, [fill(1, 'buy', 9, 1_100_000n, '2026-12-07', { feeCents: 7 })], [], '2026-12-08')
    expect(formatT(b.t)).toBe('9.901')
    expect(b.t.num * 200_000n).toBe(20n * 99_007n * b.t.den)
    expect(ibBudgetCents(100_993, b.t, 20)).toBe(10_000)
  })

  test('a sell keeps the share of T the remaining shares hold', () => {
    const b = ibBooks(cycle, [fill(1, 'buy', 99, 100_000n, '2026-12-07'), fill(2, 'sell', 33, 100_000n, '2026-12-08')], [], '2026-12-09')
    expect(formatT(b.t)).toBe('6.600')
    expect(ibBudgetCents(b.cashCents, b.t, 20)).toBe(10_000)
  })

  test('a sell at a loss costs turns: the budget shrinks', () => {
    const b = ibBooks(cycle, lossStory.slice(0, 2), [], '2026-12-09')
    expect(formatT(b.t)).toBe('5.000')
    expect(b.cashCents).toBe(140_000)
    expect(ibBudgetCents(b.cashCents, b.t, 20)).toBe(9_333)
    const c = ibBooks(cycle, lossStory, [], '2026-12-10')
    expect(formatT(c.t)).toBe('5.857')
    expect(c.cashCents).toBe(132_000)
  })

  test('a buy that takes all the cash puts T at N', () => {
    const b = ibBooks(cycle, [fill(1, 'buy', 200, 100_000n, '2026-12-07')], [], '2026-12-08')
    expect(b.t).toEqual({ num: 20n, den: 1n })
    expect(b.cashCents).toBe(0)
  })

  test('selling every share puts T at 0', () => {
    const b = ibBooks(cycle, [fill(1, 'buy', 100, 100_000n, '2026-12-07'), fill(2, 'sell', 100, 120_000n, '2026-12-08')], [], '2026-12-09')
    expect(b.t).toEqual({ num: 0n, den: 1n })
    expect(b.cashCents).toBe(220_000)
  })

  test('a cash correction keeps T and moves the budget', () => {
    const corr: IbCorrection[] = [{ id: 1, kind: 'cash', effectiveOn: '2026-12-08', amountCents: 10_000 }]
    const b = ibBooks(cycle, [fill(1, 'buy', 99, 100_000n, '2026-12-07')], corr, '2026-12-09')
    expect(formatT(b.t)).toBe('9.900')
    expect(b.cashCents).toBe(111_000)
    expect(ibBudgetCents(b.cashCents, b.t, 20)).toBe(10_990)
  })

  test('a split and a manual correction keep T', () => {
    const buy = [fill(1, 'buy', 99, 100_000n, '2026-12-07')]
    const split: IbCorrection[] = [{ id: 1, kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 }]
    expect(formatT(ibBooks(cycle, buy, split, '2026-12-09').t)).toBe('9.900')
    const manual: IbCorrection[] = [{ id: 1, kind: 'manual', effectiveOn: '2026-12-08', shares: 50, avgPrice: 90_000n }]
    expect(formatT(ibBooks(cycle, buy, manual, '2026-12-09').t)).toBe('9.900')
  })

  test('a day\'s fills apply by place: a sell before the close comes first', () => {
    const base = [fill(1, 'buy', 100, 100_000n, '2026-12-07'), fill(2, 'buy', 10, 100_000n, '2026-12-08')]
    const early = ibBooks(cycle, [...base, fill(3, 'sell', 50, 120_000n, '2026-12-08', { place: 'before-close' })], [], '2026-12-09')
    expect(formatT(early.t)).toBe('5.938')
    const late = ibBooks(cycle, [...base, fill(3, 'sell', 50, 120_000n, '2026-12-08')], [], '2026-12-09')
    expect(formatT(late.t)).toBe('6.000')
  })

  test('ibBooksStepper answers the T of ibBooks on every morning', () => {
    const step = ibBooksStepper(cycle, lossStory, [])
    for (const m of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'] as const) expect(step(m).t).toEqual(ibBooks(cycle, lossStory, [], m).t)
  })

  test('730 trading days of fills: T\'s denominator is the pool until a sell, then 10⁹ × the cash left after the last sell, whatever the buys since', () => {
    const big: IbCycleParams = { ...cycle, startDate: '2024-01-02', poolCents: 100_000_000, splits: 40 }
    const days: ISODate[] = []
    for (let d: ISODate = '2024-01-02', i = 0; i < 730; d = nextTradingDay(d), i++) days.push(d)
    const fills: IbFill[] = []
    days.forEach((d, i) => {
      fills.push(fill(2 * i + 1, 'buy', 1, 100_000n, d))
      if (i % 5 === 4) fills.push(fill(2 * i + 2, 'sell', 1, 101_000n, d))
    })
    const step = ibBooksStepper(big, fills, [])
    const mornings = [...days, nextTradingDay(days[days.length - 1]!)]
    let den = BigInt(big.poolCents)
    mornings.forEach((m, i) => {
      const b = step(m)
      if (i > 0 && i % 5 === 0) den = 1_000_000_000n * BigInt(b.cashCents)
      if (i > 0) expect(b.t.den).toBe(den)
    })
    expect(den).toBeLessThanOrEqual(1_000_000_000n * BigInt(big.poolCents))
    expect(den).toBeGreaterThan(BigInt(big.poolCents))
  })

  describe('no cash left', () => {
    const toZero: IbCorrection[] = [
      { id: 1, kind: 'cash', effectiveOn: '2026-12-07', amountCents: -200_000 },
      { id: 2, kind: 'cash', effectiveOn: '2026-12-08', amountCents: 200_000 },
    ]
    const mornings = ['2026-12-07', '2026-12-08', '2026-12-09'] as const

    test('a cash correction to 0 and back leaves T 0 and the budget pool / N', () => {
      const zero = ibBooks(cycle, [], toZero, '2026-12-07')
      expect(zero.cashCents).toBe(0)
      expect(formatT(zero.t)).toBe('0.000')
      const back = ibBooks(cycle, [], toZero, '2026-12-09')
      expect(back.cashCents).toBe(200_000)
      expect(formatT(back.t)).toBe('0.000')
      expect(ibBudgetCents(back.cashCents, back.t, 20)).toBe(10_000)
    })

    test('a cash correction to 0 and back keeps a T above 0', () => {
      const buy = [fill(1, 'buy', 99, 100_000n, '2026-12-07')]
      const corr: IbCorrection[] = [
        { id: 1, kind: 'cash', effectiveOn: '2026-12-08', amountCents: -101_000 },
        { id: 2, kind: 'cash', effectiveOn: '2026-12-09', amountCents: 101_000 },
      ]
      const zero = ibBooks(cycle, buy, corr, '2026-12-08')
      expect(zero.cashCents).toBe(0)
      expect(formatT(zero.t)).toBe('9.900')
      const back = ibBooks(cycle, buy, corr, '2026-12-09')
      expect(back.cashCents).toBe(101_000)
      expect(formatT(back.t)).toBe('9.900')
    })

    test('a sell from 0 shares gives T 0', () => {
      const b = ibBooks(cycle, [fill(1, 'sell', 5, 100_000n, '2026-12-07')], [], '2026-12-08')
      expect(b.t).toEqual({ num: 0n, den: 1n })
    })

    test('ibBooksStepper equals ibBooks on every morning', () => {
      const step = ibBooksStepper(cycle, [], toZero)
      for (const m of mornings) expect(step(m)).toEqual(ibBooks(cycle, [], toZero, m))
    })
  })

  test('ibBudgetCents: cash when N − T <= 1, rounded half up otherwise', () => {
    expect(ibBudgetCents(6_000, { num: 39n, den: 2n }, 20)).toBe(6_000)
    expect(ibBudgetCents(140_000, { num: 5n, den: 1n }, 20)).toBe(9_333)
    expect(ibBudgetCents(0, { num: 20n, den: 1n }, 20)).toBe(0)
  })
})
