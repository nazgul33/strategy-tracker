import { describe, expect, test } from 'bun:test'
import { expectedSplitOf } from '../src/domain/ib/expected-split'
import type { IbCorrectionRow, IbRunRow } from '../src/domain/ib/repo-types'
import type { PriceSplitRow, SplitCalendarRow } from '../src/domain/repo-types'
import { addTradingDays } from '../src/domain/split-calendar'

const TODAY = '2026-12-08'
const START = '2026-11-02'
const run = { id: 7 } as IbRunRow

const entry = (over: Partial<SplitCalendarRow> = {}): SplitCalendarRow => ({
  id: 1, ticker: 'TQQQ', effectiveOn: TODAY, numerator: 2, denominator: 1, ratioText: '2 : 1', source: 'nasdaq',
  firstSeenAt: 1, lastSeenAt: 1, missed: 0, dismissedAt: null, askAfter: null, acknowledgedAt: null, announcedAt: null, goneToldAt: null, askedAt: null,
  ...over,
})
const split = (effectiveOn: string, source: 'provider' | 'owner'): PriceSplitRow =>
  ({ ticker: 'TQQQ', effectiveOn, numerator: 2, denominator: 1, source, recordedAt: '2026-12-01 00:00:00' })
const correction = (kind: IbCorrectionRow['kind'], effectiveOn: string, runId = 7): IbCorrectionRow => ({
  id: 1, runId, kind, effectiveOn, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null, createdAt: '2026-12-01 00:00:00',
})

const expected = (i: { entries?: SplitCalendarRow[]; splits?: PriceSplitRow[]; corrections?: IbCorrectionRow[]; day?: string; start?: string }) =>
  expectedSplitOf({ run, start: START, day: TODAY, entries: [], splits: [], corrections: [], ...i })

describe('expectedSplitOf', () => {
  test('an entry dated today blocks, with what the message and the page need', () => {
    expect(expected({ entries: [entry({ id: 5 })] })).toEqual({ entryId: 5, effectiveOn: TODAY, numerator: 2, denominator: 1, ratioText: '2 : 1' })
  })

  test('no entry, or one dated after the day, does not block', () => {
    expect(expected({})).toBeNull()
    expect(expected({ entries: [entry({ effectiveOn: '2026-12-09' })] })).toBeNull()
  })

  test('an entry dated before the run started does not block; one dated on its first day does', () => {
    expect(expected({ entries: [entry({ effectiveOn: '2026-11-01' })] })).toBeNull()
    expect(expected({ entries: [entry({ effectiveOn: START })] })).not.toBeNull()
  })

  test('an old entry, dated 30 trading days back, still blocks', () => {
    const old = addTradingDays(TODAY, -30)
    expect(old).toBe('2026-10-26')
    expect(expected({ entries: [entry({ effectiveOn: old })], start: '2026-10-01' })).toMatchObject({ effectiveOn: old })
    expect(expected({ entries: [entry({ effectiveOn: old })] })).toBeNull()
  })

  test.each(['provider', 'owner'] as const)('a %s split row within three trading days answers it, one four days away does not', (source) => {
    expect(expected({ entries: [entry()], splits: [split('2026-12-03', source)] })).toBeNull()
    expect(expected({ entries: [entry()], splits: [split('2026-12-11', source)] })).toBeNull()
    expect(expected({ entries: [entry()], splits: [split('2026-12-02', source)] })).not.toBeNull()
    expect(expected({ entries: [entry()], splits: [split('2026-12-14', source)] })).not.toBeNull()
  })

  test('a split or manual correction dated on or after its day covers it; one dated before does not', () => {
    for (const kind of ['split', 'manual'] as const) {
      expect(expected({ entries: [entry()], corrections: [correction(kind, TODAY)] })).toBeNull()
      expect(expected({ entries: [entry()], corrections: [correction(kind, '2026-12-09')] })).toBeNull()
      expect(expected({ entries: [entry()], corrections: [correction(kind, '2026-12-07')] })).not.toBeNull()
    }
  })

  test('a "no split" within three trading days of its day answers it, one four days away does not', () => {
    expect(expected({ entries: [entry()], corrections: [correction('none', '2026-12-03')] })).toBeNull()
    expect(expected({ entries: [entry()], corrections: [correction('none', '2026-12-11')] })).toBeNull()
    expect(expected({ entries: [entry()], corrections: [correction('none', '2026-12-02')] })).not.toBeNull()
    expect(expected({ entries: [entry()], corrections: [correction('none', '2026-12-14')] })).not.toBeNull()
  })

  test('a cash correction does not cover it, nor does a correction of another run', () => {
    expect(expected({ entries: [entry()], corrections: [correction('cash', TODAY)] })).not.toBeNull()
    expect(expected({ entries: [entry()], corrections: [correction('split', TODAY, 8)] })).not.toBeNull()
  })

  test('a dismissed or gone entry does not block; one missed once still does', () => {
    expect(expected({ entries: [entry({ dismissedAt: 5 })] })).toBeNull()
    expect(expected({ entries: [entry({ missed: 2 })] })).toBeNull()
    expect(expected({ entries: [entry({ missed: 1 })] })).not.toBeNull()
  })

  test('an entry whose ratio could not be read blocks, with its text', () => {
    expect(expected({ entries: [entry({ numerator: null, denominator: null, ratioText: 'two for one' })] }))
      .toEqual({ entryId: 1, effectiveOn: TODAY, numerator: null, denominator: null, ratioText: 'two for one' })
  })

  test('with two, the older; once it is answered the newer one is what blocks', () => {
    const older = entry({ id: 9, effectiveOn: '2026-12-01' })
    const newer = entry({ id: 2 })
    expect(expected({ entries: [newer, older] })).toMatchObject({ entryId: 9 })
    // a correction dated on the older entry's day covers it only; one dated on the newer entry's day covers both
    expect(expected({ entries: [newer, older], corrections: [correction('split', '2026-12-01')] })).toMatchObject({ entryId: 2 })
    expect(expected({ entries: [newer, older], corrections: [correction('manual', TODAY)] })).toBeNull()
    expect(expected({ entries: [newer, older], splits: [split('2026-12-01', 'provider')] })).toMatchObject({ entryId: 2 })
  })

  test('a day that is a weekend counts as the next trading day for the entry\'s answer', () => {
    // Saturday 2026-12-05 is 0 trading days from Monday 2026-12-07
    expect(expected({ entries: [entry({ effectiveOn: '2026-12-05' })], splits: [split('2026-12-07', 'provider')] })).toBeNull()
  })
})
