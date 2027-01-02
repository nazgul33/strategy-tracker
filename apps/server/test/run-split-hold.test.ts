import { describe, expect, test } from 'bun:test'
import type { PriceSplitRow, SplitCalendarRow } from '../src/domain/repo-types'
import type { RunSplitAnswerRow } from '../src/domain/run-split-types'
import { answerFor, applyingSplits, tradingDayOf, type SplitHoldRun } from '../src/domain/run-split-hold'
import { makeSplitCalendarFake } from './split-calendar-fakes'

const run: SplitHoldRun = { id: 1, ticker: 'XYZ', status: 'active', createdAt: '2026-11-01 10:00:00' }
const cal = (effectiveOn: string, o: Partial<SplitCalendarRow> = {}): SplitCalendarRow =>
  makeSplitCalendarFake().seed([{ ticker: 'XYZ', effectiveOn, numerator: 1, denominator: 10, ...o }])[0]!
const row = (effectiveOn: string, source: 'provider' | 'owner' = 'provider', o: Partial<PriceSplitRow> = {}): PriceSplitRow =>
  ({ ticker: 'XYZ', effectiveOn, numerator: 1, denominator: 10, source, recordedAt: '2026-12-01 00:00:00', ...o })
const ans = (effectiveOn: string, o: Partial<RunSplitAnswerRow> = {}): RunSplitAnswerRow => ({
  id: 1, runId: 1, ticker: 'XYZ', effectiveOn, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 4, cashInLieuCents: 0,
  sharesBefore: 45, stateBefore: null, createdAt: '2026-12-10 00:00:00', createdAtMs: 0, ...o,
})
const base = { run, holdFrom: '2026-11-15', today: '2026-12-10', entries: [] as SplitCalendarRow[], splits: [] as PriceSplitRow[] }

/** The oldest split that applies to the run and has no answer of its own; null when none. */
const oldestUnanswered = (i: Parameters<typeof applyingSplits>[0] & { answers: readonly RunSplitAnswerRow[] }) =>
  applyingSplits(i).find((s) => answerFor(s, i.answers) === null) ?? null

describe('the split hold rule', () => {
  test('calendar entry alone holds from its day', () => {
    const h = oldestUnanswered({ ...base, entries: [cal('2026-12-10')], answers: [] })
    expect(h).toEqual({ effectiveOn: '2026-12-10', numerator: 1, denominator: 10, recorded: false, source: 'calendar' })
    expect(oldestUnanswered({ ...base, today: '2026-12-09', entries: [cal('2026-12-10')], answers: [] })).toBeNull()
  })

  test('a provider row alone holds, recorded true', () => {
    const h = oldestUnanswered({ ...base, splits: [row('2026-12-08')], answers: [] })
    expect(h).toMatchObject({ effectiveOn: '2026-12-08', recorded: true, source: 'provider' })
    expect(oldestUnanswered({ ...base, splits: [row('2026-12-08', 'owner')], answers: [] })).toMatchObject({ recorded: false, source: 'owner' })
  })

  test("a row and an entry two trading days apart are one split, the row's day and ratio", () => {
    const list = applyingSplits({ ...base, entries: [cal('2026-12-08')], splits: [row('2026-12-10', 'provider', { numerator: 1, denominator: 8 })] })
    expect(list).toEqual([{ effectiveOn: '2026-12-10', numerator: 1, denominator: 8, recorded: true, source: 'provider' }])
  })

  test('a row dated after today holds nothing, and it still answers a near entry: the entry does not hold either until the row applies', () => {
    expect(oldestUnanswered({ ...base, splits: [row('2026-12-11')], answers: [] })).toBeNull()
    expect(oldestUnanswered({ ...base, entries: [cal('2026-12-10')], splits: [row('2026-12-11')], answers: [] })).toBeNull()
    expect(oldestUnanswered({ ...base, today: '2026-12-11', entries: [cal('2026-12-10')], splits: [row('2026-12-11')], answers: [] }))
      .toMatchObject({ effectiveOn: '2026-12-11', recorded: true, source: 'provider' })
  })

  test("a run created on the split's day is not held", () => {
    const entries = [cal('2026-12-08')]
    expect(oldestUnanswered({ ...base, run: { ...run, createdAt: '2026-12-08 09:00:00' }, entries, answers: [] })).toBeNull()
    expect(oldestUnanswered({ ...base, run: { ...run, createdAt: '2026-12-09 09:00:00' }, entries, answers: [] })).toBeNull()
    expect(oldestUnanswered({ ...base, run: { ...run, createdAt: '2026-12-07 09:00:00' }, entries, answers: [] })).not.toBeNull()
  })

  test("the creation day is New York's: a run created the evening before the split is held, one created on its morning is not", () => {
    const i = { ...base, holdFrom: '2026-03-01', today: '2026-03-10', entries: [cal('2026-03-10')], answers: [] }
    // 21:30 on March 9 and 10:00 on March 10 in New York
    expect(oldestUnanswered({ ...i, run: { ...run, createdAt: '2026-03-10 01:30:00' } })?.effectiveOn).toBe('2026-03-10')
    expect(oldestUnanswered({ ...i, run: { ...run, createdAt: '2026-03-10 14:00:00' } })).toBeNull()
  })

  test('a creation stamp that cannot be read counts as created before the split', () => {
    expect(oldestUnanswered({ ...base, run: { ...run, createdAt: '' }, entries: [cal('2026-12-08')], answers: [] })).not.toBeNull()
  })

  test('a split before splitHoldFrom holds nothing; no splitHoldFrom holds nothing', () => {
    const entries = [cal('2026-12-08')]
    expect(oldestUnanswered({ ...base, holdFrom: '2026-12-09', entries, answers: [] })).toBeNull()
    expect(oldestUnanswered({ ...base, holdFrom: '2026-12-08', entries, answers: [] })).not.toBeNull()
    expect(oldestUnanswered({ ...base, holdFrom: null, entries, answers: [] })).toBeNull()
  })

  test('a Saturday split holds from Monday; an answer dated Monday covers it', () => {
    expect(tradingDayOf('2026-12-12')).toBe('2026-12-14')
    const entries = [cal('2026-12-12')]
    const today = '2026-12-14'
    expect(oldestUnanswered({ ...base, today, entries, answers: [] })?.effectiveOn).toBe('2026-12-14')
    expect(oldestUnanswered({ ...base, today, entries, answers: [ans('2026-12-14')] })).toBeNull()
  })

  test('a Saturday entry or row holds nothing on Sunday, and holds on Monday', () => {
    for (const src of [{ entries: [cal('2026-12-12')] }, { splits: [row('2026-12-12')] }]) {
      expect(oldestUnanswered({ ...base, today: '2026-12-12', ...src, answers: [] })).toBeNull()
      expect(oldestUnanswered({ ...base, today: '2026-12-13', ...src, answers: [] })).toBeNull()
      expect(oldestUnanswered({ ...base, today: '2026-12-14', ...src, answers: [] })?.effectiveOn).toBe('2026-12-14')
    }
  })

  test('two splits: the oldest unanswered holds, then the next', () => {
    const entries = [cal('2026-12-02'), cal('2026-12-09', { numerator: 1, denominator: 5 })]
    expect(oldestUnanswered({ ...base, entries, answers: [] })?.effectiveOn).toBe('2026-12-02')
    // the answer for the second split is 5 trading days after the first, so it covers only the second
    expect(oldestUnanswered({ ...base, entries, answers: [ans('2026-12-02')] })).toMatchObject({ effectiveOn: '2026-12-09', denominator: 5 })
    expect(oldestUnanswered({ ...base, entries, answers: [ans('2026-12-02'), ans('2026-12-09', { id: 2 })] })).toBeNull()
  })

  test('a paused run is held, a closed run is not', () => {
    const entries = [cal('2026-12-08')]
    expect(oldestUnanswered({ ...base, run: { ...run, status: 'paused' }, entries, answers: [] })).not.toBeNull()
    expect(oldestUnanswered({ ...base, run: { ...run, status: 'closed' }, entries, answers: [] })).toBeNull()
  })

  test('an answer covers a split within three trading days whatever its ratio', () => {
    const entries = [cal('2026-12-08')]
    expect(oldestUnanswered({ ...base, entries, answers: [ans('2026-12-11', { numerator: 7, denominator: 3 })] })).toBeNull()
    expect(oldestUnanswered({ ...base, today: '2026-12-15', entries, answers: [ans('2026-12-14')] })).not.toBeNull()
  })

  test('a gone or dismissed entry and an entry after today hold nothing', () => {
    for (const e of [cal('2026-12-08', { missed: 2 }), cal('2026-12-08', { dismissedAt: 1 }), cal('2026-12-11')]) {
      expect(oldestUnanswered({ ...base, entries: [e], answers: [] })).toBeNull()
    }
  })
})
