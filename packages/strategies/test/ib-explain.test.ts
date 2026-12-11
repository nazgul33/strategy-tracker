import { describe, test, expect } from 'bun:test'
import { ibPlan } from '@st/strategies/infinite-buying'
import type { IbBooks, IbDayKind, IbExplainCode, IbFrac, IbMorning, IbShaping } from '@st/strategies/infinite-buying'

const S: IbShaping = { takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30 }
const morning = (kind: IbDayKind, b: IbBooks, t: IbFrac, extra: Partial<IbMorning> = {}): IbMorning => ({
  date: '2026-12-08', kind, books: b, t, mode: 'normal', reverseDay: 0, reverseEnteredOn: null, reverseReason: null, reverseOnPrice: false,
  lastClose: null, prevCloses: [], warnings: [], ...extra,
})
const books = (shares: number, avg: bigint, cashCents: number): IbBooks => ({ shares, avg, cashCents, feesCents: 0, realizedCents: 0, buys: 1, sells: 0, t: { num: 0n, den: 1n } })
const cyc = (splits: 20 | 40, poolCents: number, volatilityPpm: number) => ({ startDate: '2026-12-07', poolCents, surplusCents: 0, splits, volatilityPpm, costPpm: 0 } as const)

const firstHalf = () => ibPlan(morning('first-half', books(8, 608_600n, 950_000), { num: 1n, den: 1n }),
  { cycle: cyc(20, 1_000_000, 200_000), ref: { price: 600_000n, source: 'premarket' }, shaping: { ...S, takeProfitPpm: 200_000 }, costPpm: 0 })
const step = (p: ReturnType<typeof firstHalf>, code: IbExplainCode) => p.explain.find((s) => s.code === code)!

describe('ib explanation steps', () => {
  test('first half: the codes in order and the values', () => {
    const p = firstHalf()
    expect(p.explain.map((s) => s.code)).toEqual(['mode', 't-running', 'half', 'cash', 'buy-amount', 'star', 'ref', 'row-main', 'row-average', 'ladder', 'quarter', 'take-profit'])
    expect(step(p, 'mode').params).toEqual({ kind: 'first-half' })
    expect(step(p, 't-running').params).toEqual({ t: '1.000', n: 20 })
    expect(step(p, 'half').params).toEqual({ t: '1.000', half: 10, which: 'first' })
    expect(step(p, 'cash').params).toEqual({ cash: '9500.00', surplus: '0.00' })
    expect(step(p, 'buy-amount').params).toEqual({ source: 'budget', amount: '500.00', feePpm: 0, net: '500.00' })
    expect(step(p, 'star').params).toEqual({ cPpm: 200_000, t: '1.000', n: 20, starPpm: 180_000, avg: '60.86', star: '71.81' })
    expect(step(p, 'ref').params).toEqual({ price: '60.00', source: 'premarket', low: '42.00', high: '78.00' })
    expect(step(p, 'row-main').params).toEqual({ basis: 'star', price: '71.80', shares: 3 })
    expect(step(p, 'row-average').params).toEqual({ price: '60.86', shares: 5 })
    expect(step(p, 'ladder').params).toEqual({ rows: 3, top: '55.55', bottom: '45.45', floor: '42.00' })
    expect(step(p, 'quarter').params).toEqual({ held: 8, shares: 2, price: '71.81' })
    expect(step(p, 'take-profit').params).toEqual({ avg: '60.86', pPpm: 200_000, price: '73.04', shares: 6, type: 'limit' })
  })
  test('first buy: no t or star steps', () => {
    const p = ibPlan(morning('first-buy', books(0, 0n, 2_471_560), { num: 0n, den: 1n }),
      { cycle: cyc(40, 2_471_560, 150_000), ref: { price: 459_300n, source: 'premarket' }, shaping: S, costPpm: 0 })
    expect(p.explain.map((s) => s.code)).toEqual(['mode', 'cash', 'buy-amount', 'ref', 'row-main', 'ladder'])
    expect(step(p, 'row-main').params).toEqual({ basis: 'first', price: '50.52', shares: 12 })
  })
  test('big number: a step with the merged row', () => {
    const p = ibPlan(morning('first-half', books(281, 397_100n, 1_275_300), { num: 7247n, den: 1000n }),
      { cycle: cyc(20, 2_000_000, 150_000), ref: { price: 300_000n, source: 'premarket' }, shaping: S, costPpm: 0 })
    expect(step(p, 'big-number').params).toEqual({ price: '34.50', shares: 28, rows: 5 })
    const codes = p.explain.map((s) => s.code)
    expect(codes.indexOf('big-number')).toBe(codes.indexOf('ladder') + 1)
  })
  test('all the cash is the buy amount when N − T is 1 or less', () => {
    const p = ibPlan(morning('second-half', books(10, 100_000n, 6_000), { num: 39n, den: 2n }),
      { cycle: cyc(20, 200_000, 150_000), ref: { price: 100_000n, source: 'premarket' }, shaping: S, costPpm: 10_000 })
    expect(p.explain.map((s) => s.code).slice(0, 3)).toEqual(['mode', 't-running', 'half'])
    expect(step(p, 'buy-amount').params).toEqual({ source: 'all-cash', amount: '60.00', feePpm: 10_000, net: '59.41' })
  })
  test('reverse day 2: entry, stay test, star from closes, rows and the sell', () => {
    const m: IbMorning = {
      date: '2026-12-08', kind: 'reverse', t: { num: 3950n, den: 100n }, mode: 'reverse', reverseDay: 2, reverseEnteredOn: '2026-12-07', reverseReason: 't', reverseOnPrice: false,
      lastClose: 486_200n, prevCloses: [486_200n, 486_200n, 486_200n, 486_200n, 486_200n], warnings: [], books: books(190, 600_000n, 217_788),
    }
    const p = ibPlan(m, { cycle: cyc(40, 2_274_000, 200_000), ref: { price: 400_000n, source: 'premarket' }, shaping: S, costPpm: 0 })
    const codes = p.explain.map((s) => s.code)
    const wanted: IbExplainCode[] = ['reverse-entered', 'reverse-stay-test', 'star-reverse', 'row-main', 'ladder', 'reverse-sell']
    for (const c of wanted) expect(codes).toContain(c)
    expect(codes.indexOf('reverse-entered')).toBe(1)
    expect(step(p, 'reverse-entered').params).toEqual({ on: '2026-12-07', reason: 't', day: 2 })
    expect(step(p, 'reverse-stay-test').params).toEqual({ lastClose: '48.62', line: '48.00', oneShare: '48.62', t: '39.500', tMax: 39 })
    expect(step(p, 'star-reverse').params).toEqual({ closes: '48.62, 48.62, 48.62, 48.62, 48.62', star: '48.62' })
    expect(step(p, 'buy-amount').params.source).toBe('quarter-cash')
    expect(step(p, 'row-main').params).toEqual({ basis: 'reverse', price: '48.61', shares: 11 })
    expect(step(p, 'reverse-sell').params).toEqual({ held: 190, divisor: 20, shares: 9, type: 'loc', price: '48.62' })
  })
  test('a market-on-close sell has no price', () => {
    const m: IbMorning = {
      date: '2026-12-08', kind: 'reverse', t: { num: 3281n, den: 100n }, mode: 'reverse', reverseDay: 1, reverseEnteredOn: '2026-12-08', reverseReason: 'price', reverseOnPrice: false,
      lastClose: 486_200n, prevCloses: [486_200n], warnings: [], books: books(190, 600_000n, 217_788),
    }
    const p = ibPlan(m, { cycle: cyc(40, 2_274_000, 200_000), ref: { price: 400_000n, source: 'premarket' }, shaping: S, costPpm: 0 })
    expect(step(p, 'reverse-sell').params).toEqual({ held: 190, divisor: 20, shares: 9, type: 'moc', price: '' })
    expect(p.explain.map((s) => s.code)).not.toContain('row-main')
  })
  test('a warning is a step, after the rest', () => {
    const p = ibPlan(morning('first-buy', books(0, 0n, 100_000), { num: 0n, den: 1n }, { warnings: ['missing-close'] }),
      { cycle: cyc(40, 100_000, 150_000), ref: { price: 459_300n, source: 'premarket' }, shaping: S, costPpm: 0 })
    expect(p.warnings).toEqual(['missing-close', 'forced-minimum'])
    expect(p.explain.slice(-2)).toEqual([
      { code: 'warning', params: { code: 'missing-close' } },
      { code: 'warning', params: { code: 'forced-minimum' } },
    ])
  })
})
