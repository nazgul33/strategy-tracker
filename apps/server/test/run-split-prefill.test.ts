import { describe, expect, test } from 'bun:test'
import type { PriceSplitRow } from '../src/domain/repo-types'
import type { RunSplitAnswerRow } from '../src/domain/run-split-types'
import { closeThroughAnswers, splitPrefill } from '../src/domain/run-split-prefill'

const day = '2026-12-10'
const ans = (o: Partial<RunSplitAnswerRow> = {}): RunSplitAnswerRow => ({
  id: 1, runId: 1, ticker: 'XYZ', effectiveOn: day, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 4, cashInLieuCents: 0,
  sharesBefore: 45, stateBefore: null, createdAt: '2026-12-10 00:00:00', createdAtMs: 0, ...o,
})
const provider: PriceSplitRow = { ticker: 'XYZ', effectiveOn: day, numerator: 1, denominator: 10, source: 'provider', recordedAt: '2026-12-10 00:00:00' }

describe('splitPrefill', () => {
  test('1-for-10 of 45 with a close in the old terms', () => {
    const r = splitPrefill({ sharesBefore: 45, numerator: 1, denominator: 10, close: { date: '2026-12-09', close: 50_000n }, effectiveOn: day, recorded: false })
    expect(r).toEqual({ sharesAfter: 4, cashInLieuCents: 2500 })
  })
  test('recorded, the close already in the new terms', () => {
    const r = splitPrefill({ sharesBefore: 45, numerator: 1, denominator: 10, close: { date: '2026-12-09', close: 500_000n }, effectiveOn: day, recorded: true })
    expect(r).toEqual({ sharesAfter: 4, cashInLieuCents: 2500 })
  })
  test('4-for-1 of 25 gives 100 and no cash', () => {
    const r = splitPrefill({ sharesBefore: 25, numerator: 4, denominator: 1, close: { date: day, close: 100_000n }, effectiveOn: day, recorded: false })
    expect(r).toEqual({ sharesAfter: 100, cashInLieuCents: 0 })
  })
  test('3-for-2 of 7 gives 10 and half a share of cash', () => {
    const r = splitPrefill({ sharesBefore: 7, numerator: 3, denominator: 2, close: { date: day, close: 100_000n }, effectiveOn: day, recorded: false })
    expect(r).toEqual({ sharesAfter: 10, cashInLieuCents: 500 })
  })
  test('no close, no cash', () => {
    expect(splitPrefill({ sharesBefore: 45, numerator: 1, denominator: 10, close: null, effectiveOn: day, recorded: false })).toEqual({ sharesAfter: 4, cashInLieuCents: 0 })
  })
})

describe('closeThroughAnswers', () => {
  const close = { date: '2026-12-09', close: 50_000n }
  test('an answered calendar-only split converts an earlier close', () => {
    expect(closeThroughAnswers(close, [ans()], [], day)).toBe(500_000n)
  })
  test('a provider row near the answer leaves the close unchanged', () => {
    expect(closeThroughAnswers(close, [ans()], [provider], day)).toBe(50_000n)
  })
  test('a none answer leaves the close unchanged', () => {
    expect(closeThroughAnswers(close, [ans({ kind: 'none' })], [], day)).toBe(50_000n)
  })
  test("a close dated on the split's day is unchanged", () => {
    expect(closeThroughAnswers({ date: day, close: 50_000n }, [ans()], [], day)).toBe(50_000n)
  })
  test('a split after the day is not applied', () => {
    expect(closeThroughAnswers(close, [ans()], [], '2026-12-09')).toBe(50_000n)
  })
})
