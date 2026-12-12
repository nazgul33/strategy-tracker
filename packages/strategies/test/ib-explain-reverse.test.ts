import { describe, test, expect } from 'bun:test'
import { ibPlan } from '@st/strategies/infinite-buying'
import type { IbBooks, IbMorning, IbShaping } from '@st/strategies/infinite-buying'

const S: IbShaping = { takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30 }
const books = (shares: number, avg: bigint, cashCents: number): IbBooks => ({ shares, avg, cashCents, feesCents: 0, realizedCents: 0, buys: 1, sells: 0, t: { num: 0n, den: 1n } })
const reverseDay = (extra: Partial<IbMorning>): IbMorning => ({
  date: '2026-12-08', kind: 'reverse', t: { num: 1750n, den: 100n }, mode: 'reverse', reverseDay: 2, reverseEnteredOn: '2026-12-07', reverseReason: 't', reverseOnPrice: false,
  lastClose: 486_200n, prevCloses: [486_200n, 486_200n, 486_200n, 486_200n, 486_200n], warnings: [], books: books(190, 600_000n, 217_788), ...extra,
})
const plan = (m: IbMorning) => ibPlan(m, {
  cycle: { startDate: '2026-12-07', poolCents: 2_274_000, surplusCents: 0, splits: 20, volatilityPpm: 200_000, costPpm: 0 },
  ref: { price: 400_000n, source: 'premarket' }, shaping: S, costPpm: 0,
})
const step = (m: IbMorning, code: 'reverse-entered' | 'reverse-stay-test') => plan(m).explain.find((s) => s.code === code)!

describe('ib explanation of a reverse threshold', () => {
  test("the exit test prints the morning's threshold: 17.5 as text, 17.0 as the number 17", () => {
    expect(step(reverseDay({ reverseAboveTenths: 175 }), 'reverse-stay-test').params.tMax).toBe('17.5')
    expect(step(reverseDay({ reverseAboveTenths: 170 }), 'reverse-stay-test').params.tMax).toBe(17)
    expect(step(reverseDay({ reverseAboveTenths: 190 }), 'reverse-stay-test').params.tMax).toBe(19)
    expect(step(reverseDay({}), 'reverse-stay-test').params.tMax).toBe(19)
  })
  test('reverse-entered by T names the value as above only when it is not N − 1', () => {
    expect(step(reverseDay({ reverseAboveTenths: 174 }), 'reverse-entered').params).toEqual({ on: '2026-12-07', reason: 't', day: 2, above: '17.4' })
    expect(step(reverseDay({ reverseAboveTenths: 190 }), 'reverse-entered').params).toEqual({ on: '2026-12-07', reason: 't', day: 2 })
    expect(step(reverseDay({}), 'reverse-entered').params).toEqual({ on: '2026-12-07', reason: 't', day: 2 })
    expect(step(reverseDay({ reverseAboveTenths: 174, reverseReason: 'price' }), 'reverse-entered').params).toEqual({ on: '2026-12-07', reason: 'price', day: 2 })
  })
  test('reverse-entered is left out, not printed blank, when the books do not say when or why the mode began', () => {
    const codes = (extra: Partial<IbMorning>) => plan(reverseDay(extra)).explain.map((s) => s.code)
    expect(codes({})).toContain('reverse-entered')
    expect(codes({ reverseEnteredOn: null })).not.toContain('reverse-entered')
    expect(codes({ reverseReason: null })).not.toContain('reverse-entered')
    expect(codes({ reverseEnteredOn: null, reverseReason: null })).toContain('reverse-stay-test')
  })
})
