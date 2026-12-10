import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import type { PriceSplitRow } from '../src/domain/repo-types'
import { holdContext, holdExplanation, type HoldFigures } from '../src/domain/split-decisions'

// The hold kept Thursday 2026-12-03 at twice the provider's prices; the provider recorded a 2-for-1 of Tuesday 12-08, so the stored
// candles are adjusted and the provider's are not yet (a lagging split).
const day = (d: string) => d as ISODate
const split = (effectiveOn: string): PriceSplitRow => ({ ticker: 'TQQQ', effectiveOn: day(effectiveOn), numerator: 2, denominator: 1, source: 'provider', recordedAt: 'x' })
const figures = (restartedOn: string | null, o: Partial<HoldFigures> = {}): HoldFigures => ({
  through: day('2026-12-03'), factorPpm: 2_000_000, restartedOn: restartedOn === null ? null : day(restartedOn), entries: [], splits: [split('2026-12-08')], today: day('2026-12-09'), ...o,
})

describe('the context of a hold that was started again', () => {
  test('a restarted hold has no explanation but its context is the lagging split with restartedOn', () => {
    const restarted = figures('2026-12-07') // three trading days before 12-08 are 12-07, 12-04 and 12-03
    expect(holdExplanation(restarted)).toBeNull()
    expect(holdContext(restarted)).toEqual({ kind: 'lagging', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, restartedOn: '2026-12-07' })
  })

  test('a hold that was not restarted near the split has the plain context, with no restartedOn', () => {
    for (const restartedOn of [null, '2026-12-02', '2026-12-08']) {
      expect(holdExplanation(figures(restartedOn))).toEqual({ kind: 'lagging', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
      expect(holdContext(figures(restartedOn))).toEqual({ kind: 'lagging', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
    }
  })

  test('a restarted hold with no recorded split in reach has no context', () => {
    expect(holdContext(figures('2026-12-07', { splits: [] }))).toBeNull()
  })
})
