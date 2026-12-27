import { describe, expect, test } from 'bun:test'
import { ibReplay } from '@st/strategies/infinite-buying'
import type { IbClose, IbCycleParams } from '@st/strategies/infinite-buying'

const cycle: IbCycleParams = { startDate: '2026-12-07', poolCents: 500_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0 }
const morning = (target: string, closes: IbClose[]) =>
  ibReplay({ cycle, fills: [], corrections: [], holds: [], closes, priceSplits: [], target })

describe('the closes a morning reads', () => {
  test('the last five closes before the morning, the one dated the previous trading day as the last close; one dated on or after the morning is not read', () => {
    const closes: IbClose[] = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08'].map((date, i) => ({ date, close: BigInt(100_000 + i * 1_000) }))
    const m = morning('2026-12-09', closes)
    expect(m.prevCloses).toEqual([101_000n, 102_000n, 103_000n, 104_000n, 105_000n])
    expect(m.lastClose).toBe(105_000n)

    const late = morning('2026-12-07', [{ date: '2026-12-04', close: 100_000n }, { date: '2026-12-07', close: 999_000n }])
    expect(late.prevCloses).toEqual([100_000n])
    expect(late.lastClose).toBe(100_000n)
  })
  test('of several closes dated the previous trading day the last one counts; a close dated in between is no last close', () => {
    const closes: IbClose[] = [
      { date: '2026-12-04', close: 100_000n }, { date: '2026-12-04', close: 101_000n }, { date: '2026-12-05', close: 102_000n },
    ]
    const m = morning('2026-12-07', closes)
    expect(m.lastClose).toBe(101_000n)
    expect(m.prevCloses).toEqual([100_000n, 101_000n, 102_000n])
  })
  test('no close dated the previous trading day, and the unsorted input', () => {
    const closes: IbClose[] = [{ date: '2026-12-03', close: 103_000n }, { date: '2026-12-02', close: 102_000n }]
    const m = morning('2026-12-07', closes)
    expect(m.lastClose).toBeNull()
    expect(m.prevCloses).toEqual([102_000n, 103_000n])
    expect(m.warnings).toEqual(['missing-close'])
  })
  test('gapCloses: a hole among the five closes, or a missing latest close, is flagged; weekends and a short history are not', () => {
    const cases = [
      ['a hole', ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-07', '2026-12-08'], true],
      ['five consecutive trading days, over a weekend', ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08'], false],
      ['a row dated on a weekend is left out', ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-07', '2026-12-08'], false],
      ['fewer than five without a hole', ['2026-12-07', '2026-12-08'], false],
      ['a missing latest close', ['2026-12-03', '2026-12-04', '2026-12-07'], true],
    ] as const
    const at = (dates: readonly string[]) => morning('2026-12-09', dates.map((date) => ({ date, close: 100_000n })))
    expect(cases.map(([name, dates]) => [name, at(dates).gapCloses])).toEqual(cases.map(([name, , gap]) => [name, gap]))
    expect(at(cases[0][1]).prevCloses.length).toBe(5)
  })
})
