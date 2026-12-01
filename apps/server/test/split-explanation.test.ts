import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import type { PriceSplitRow, SplitCalendarRow } from '../src/domain/repo-types'
import { holdContext, holdExplanation, type HoldFigures } from '../src/domain/split-decisions'
import { makeSplitCalendarFake, type SeedRow } from './split-calendar-fakes'

// an entry of TQQQ: a day (a plain string here) and any column a test sets
type Seed = Partial<SeedRow> & { effectiveOn: string }

// T, the day the hold kept, is Thursday 2026-12-03. The trading days after it: 12-04 (1), 12-07 (2), 12-08 (3), 12-09 (4), 12-10 (5), 12-11 (6).
const T = '2026-12-03' as ISODate
const day = (d: string) => d as ISODate

const entries = (...seeds: Seed[]): SplitCalendarRow[] => makeSplitCalendarFake().seed(seeds.map((s) => ({ ticker: 'TQQQ', ...s, effectiveOn: day(s.effectiveOn) })))
const split = (effectiveOn: string, over: Partial<PriceSplitRow> = {}): PriceSplitRow => ({
  ticker: 'TQQQ', effectiveOn: day(effectiveOn), numerator: 2, denominator: 1, source: 'provider', recordedAt: 'x', ...over,
})
// a hold that kept T whose candles came back at half the stored close (what a 2-for-1 on the calendar looks like), checked on `today`
const figures = (today: string, o: Partial<HoldFigures> = {}): HoldFigures => ({
  through: T, factorPpm: 500_000, restartedOn: null, entries: [], splits: [], today: day(today), ...o,
})

describe('the explanation of a hold: calendar', () => {
  test('an entry 1 and one 5 trading days after the kept day explain it; one 6 days after does not', () => {
    for (const [on, expected] of [['2026-12-04', true], ['2026-12-10', true], ['2026-12-11', false], ['2026-12-03', false], ['2026-12-02', false]] as const) {
      const got = holdExplanation(figures('2026-12-04', { entries: entries({ effectiveOn: on }) }))
      expect(got !== null).toBe(expected)
    }
    const e = entries({ effectiveOn: '2026-12-07' })
    expect(holdExplanation(figures('2026-12-04', { entries: e }))).toEqual({ kind: 'calendar', entryId: e[0]!.id, effectiveOn: '2026-12-07', numerator: 2, denominator: 1 })
  })

  test('the factor is d/n within 2%: 1.9% off explains, 2.1% and 3% off do not', () => {
    const e = entries({ effectiveOn: '2026-12-04' })
    const at = (factorPpm: number) => holdExplanation(figures('2026-12-04', { entries: e, factorPpm }))
    expect(at(500_000)).not.toBeNull()
    expect(at(509_500)).not.toBeNull()
    expect(at(490_500)).not.toBeNull()
    expect(at(510_500)).toBeNull()
    expect(at(489_500)).toBeNull()
    expect(at(515_000)).toBeNull()
    expect(at(2_000_000)).toBeNull() // the other direction is a split already recorded, not an entry
  })

  test('a 1-for-8 reverse split is d/n = 8: candles that came back at 8 times explain it', () => {
    const e = entries({ effectiveOn: '2026-12-04', numerator: 1, denominator: 8, ratioText: '1 : 8' })
    expect(holdExplanation(figures('2026-12-04', { entries: e, factorPpm: 8_000_000 }))).toMatchObject({ kind: 'calendar', numerator: 1, denominator: 8 })
    expect(holdExplanation(figures('2026-12-04', { entries: e, factorPpm: 500_000 }))).toBeNull()
  })

  test('not for a recorded, a dismissed or a gone entry, nor one with no ratio; an entry answered by an owner\'s row only still explains', () => {
    const f = (o: Partial<SeedRow>, splits: PriceSplitRow[] = []) => holdExplanation(figures('2026-12-04', { entries: entries({ effectiveOn: '2026-12-04', ...o }), splits }))
    expect(f({})).not.toBeNull()
    expect(f({}, [split('2026-12-07')])).toBeNull() // recorded: a provider's row within three trading days, whatever the ratio
    expect(f({}, [split('2026-12-04', { numerator: 3, denominator: 1 })])).toBeNull()
    expect(f({}, [split('2026-12-04', { source: 'owner' })])).not.toBeNull()
    expect(f({ dismissedAt: 1 })).toBeNull()
    expect(f({ missed: 2 })).toBeNull()
    expect(f({ missed: 1 })).not.toBeNull()
    expect(f({ numerator: null, denominator: null })).toBeNull()
  })

  test('it holds through the fifth trading day after the entry\'s day and not on the sixth', () => {
    const e = entries({ effectiveOn: '2026-12-04' })
    // 12-07, 12-08, 12-09, 12-10, 12-11 are the first five trading days after 12-04
    expect(holdExplanation(figures('2026-12-11', { entries: e }))).not.toBeNull()
    expect(holdExplanation(figures('2026-12-14', { entries: e }))).toBeNull()
  })

  test('of several entries in reach the oldest explains; one that runs out leaves the next', () => {
    const e = entries({ effectiveOn: '2026-12-07' }, { effectiveOn: '2026-12-04' })
    expect(holdExplanation(figures('2026-12-04', { entries: e }))).toMatchObject({ effectiveOn: '2026-12-04' })
    expect(holdExplanation(figures('2026-12-14', { entries: e }))).toMatchObject({ effectiveOn: '2026-12-07' })
    expect(holdExplanation(figures('2026-12-15', { entries: e }))).toBeNull()
  })
})

describe('the explanation of a hold: lagging', () => {
  // the stored candles were adjusted for a recorded 2-for-1 and the provider's were not: they came back at twice the stored close
  const lag = (today: string, o: Partial<HoldFigures> = {}) => holdExplanation(figures(today, { factorPpm: 2_000_000, splits: [split('2026-12-04')], ...o }))

  test('a provider\'s split 1 to 5 trading days after the kept day with n/d within 2% of the factor explains it', () => {
    expect(lag('2026-12-04')).toEqual({ kind: 'lagging', effectiveOn: '2026-12-04', numerator: 2, denominator: 1 })
    expect(lag('2026-12-04', { splits: [split('2026-12-10')] })).not.toBeNull()
    expect(lag('2026-12-04', { splits: [split('2026-12-11')] })).toBeNull()
    expect(lag('2026-12-04', { splits: [split('2026-12-03')] })).toBeNull()
    expect(lag('2026-12-04', { factorPpm: 2_039_000 })).not.toBeNull()
    expect(lag('2026-12-04', { factorPpm: 2_041_000 })).toBeNull()
    expect(lag('2026-12-04', { factorPpm: 500_000 })).toBeNull()
  })

  test('a 1-for-8 reverse split lags at n/d = 1/8', () => {
    const got = lag('2026-12-04', { factorPpm: 125_000, splits: [split('2026-12-04', { numerator: 1, denominator: 8 })] })
    expect(got).toEqual({ kind: 'lagging', effectiveOn: '2026-12-04', numerator: 1, denominator: 8 })
  })

  test('not for an owner\'s split', () => {
    expect(lag('2026-12-04', { splits: [split('2026-12-04', { source: 'owner' })] })).toBeNull()
  })

  test('it holds through the tenth trading day after the split\'s day and not the eleventh', () => {
    // 12-07 .. 12-11 (5), 12-14 .. 12-18 (10)
    expect(lag('2026-12-18')).not.toBeNull()
    expect(lag('2026-12-21')).toBeNull()
  })

  test('not when the ticker was started again in the three trading days before the split\'s day; a restart on that day or earlier is no obstacle', () => {
    const at = (restartedOn: string | null) => lag('2026-12-08', { restartedOn: restartedOn === null ? null : day(restartedOn), splits: [split('2026-12-08')] })
    // the three trading days before 12-08 are 12-07, 12-04 and 12-03
    expect(at('2026-12-03')).toBeNull()
    expect(at('2026-12-04')).toBeNull()
    expect(at('2026-12-07')).toBeNull()
    expect(at('2026-12-02')).not.toBeNull()
    expect(at('2026-12-08')).not.toBeNull()
    expect(at(null)).not.toBeNull()
  })

  test('of two recorded splits in reach the older one is named, whatever the order they come in', () => {
    const got = lag('2026-12-08', { splits: [split('2026-12-07'), split('2026-12-04')] })
    expect(got).toEqual({ kind: 'lagging', effectiveOn: '2026-12-04', numerator: 2, denominator: 1 })
    expect(lag('2026-12-08', { splits: [split('2026-12-04'), split('2026-12-07')] })).toMatchObject({ effectiveOn: '2026-12-04' })
    // the older one's ten days run out first: the newer one explains it then
    expect(lag('2026-12-21', { splits: [split('2026-12-07'), split('2026-12-04')] })).toMatchObject({ effectiveOn: '2026-12-07' })
  })

  test('the calendar is checked first when both apply', () => {
    // the entry is four trading days from the recorded split, so that it is not recorded by it
    const e = entries({ effectiveOn: '2026-12-10', numerator: 1, denominator: 2, ratioText: '1 : 2' })
    expect(holdExplanation(figures('2026-12-10', { factorPpm: 2_000_000, entries: e, splits: [split('2026-12-04')] }))).toMatchObject({ kind: 'calendar' })
  })
})

describe('a hold with no kept day or no factor', () => {
  test('has no explanation and no context, whatever the calendar lists', () => {
    const e = entries({ effectiveOn: '2026-12-04' })
    for (const o of [{ through: null }, { factorPpm: null }, { factorPpm: 0 }]) {
      expect(holdExplanation(figures('2026-12-04', { entries: e, ...o }))).toBeNull()
      expect(holdContext(figures('2026-12-04', { entries: e, ...o }))).toBeNull()
    }
  })
})

describe('the context of a hold whose explanation ran out', () => {
  test('is the explanation its figures give with the time limits ignored; null when none ever applied', () => {
    const e = entries({ effectiveOn: '2026-12-04' })
    expect(holdExplanation(figures('2026-12-21', { entries: e }))).toBeNull()
    expect(holdContext(figures('2026-12-21', { entries: e }))).toMatchObject({ kind: 'calendar', effectiveOn: '2026-12-04' })
    expect(holdContext(figures('2026-12-21', { factorPpm: 2_000_000, splits: [split('2026-12-04')] }))).toMatchObject({ kind: 'lagging' })
    expect(holdContext(figures('2026-12-21', { factorPpm: 900_000, entries: e }))).toBeNull()
    expect(holdContext(figures('2026-12-21'))).toBeNull()
  })
})
