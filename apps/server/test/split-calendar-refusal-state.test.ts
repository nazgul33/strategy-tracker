import { describe, expect, spyOn, test } from 'bun:test'
import { SPLIT_CALENDAR_REFUSAL, examplesFrom, judgeRead, readRefusal, type RefusalState } from '../src/domain/split-calendar-refusal'

const state = (over: Partial<RefusalState> = {}): RefusalState => ({
  token: 'abcdef012345', since: '2026-12-01T09:15:00.000Z', keys: ['AAA|2026-12-20', 'BBB|2026-12-21'], listed: 10, missing: 2, askedAt: null, answer: null, answeredAt: null, ...over,
})
const row = (n: number) => ({ ticker: `T${n}`, effectiveOn: '2026-12-20' })
const NOW = new Date('2026-12-16T09:15:00Z')

describe('readRefusal', () => {
  test('no key and \'\' are null and silent; bad JSON is null and logged once per text', () => {
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(readRefusal({})).toBeNull()
      expect(readRefusal({ [SPLIT_CALENDAR_REFUSAL]: '' })).toBeNull()
      expect(error).not.toHaveBeenCalled()
      expect(readRefusal({ [SPLIT_CALENDAR_REFUSAL]: '{oops' })).toBeNull()
      expect(readRefusal({ [SPLIT_CALENDAR_REFUSAL]: '{oops' })).toBeNull()
      expect(readRefusal({ [SPLIT_CALENDAR_REFUSAL]: '{"keys":[]}' })).toBeNull() // no token
      expect(readRefusal({ [SPLIT_CALENDAR_REFUSAL]: '{"token":"a","since":"2026-12-01T00:00:00Z"}' })).toBeNull() // no keys
      expect(error.mock.calls.map((c) => c[0])).toEqual(Array(3).fill('[split-calendar] the refusal state cannot be read; taken as none:'))
      expect(error.mock.calls.map((c) => c[1])).toEqual(['{oops', '{"keys":[]}', '{"token":"a","since":"2026-12-01T00:00:00Z"}'])
    } finally {
      error.mockRestore()
    }
  })

  test('a stored state reads back whole', () => {
    expect(readRefusal({ [SPLIT_CALENDAR_REFUSAL]: JSON.stringify(state({ answer: 'keep', answeredAt: '2026-12-02T10:00:00.000Z' })) }))
      .toEqual(state({ answer: 'keep', answeredAt: '2026-12-02T10:00:00.000Z' }))
  })
})

describe('judgeRead', () => {
  const token = () => 'new000000000'

  test('is pure: a state answered accept applies; 30 days later a state still refuses when its keys are missing', () => {
    const accepted = state({ answer: 'accept' })
    const listed = Array.from({ length: 12 }, (_, i) => row(i))
    expect(judgeRead({ state: accepted, listed, answered: new Set(), now: NOW, token })).toEqual({ kind: 'apply', ended: null, accepted })
    const held = state()
    const later = new Date('2027-01-15T09:15:00Z')
    const refuse = judgeRead({ state: held, listed: [], answered: new Set(['AAA|2026-12-20']), now: later, token })
    expect(refuse).toEqual({ kind: 'refuse', state: { ...held, missing: 1 }, opened: false, lacking: 0, listed: 0, ended: null })
  })

  test('a state with every key answered ends; the read goes on to the mass-miss check', () => {
    const held = state()
    const answered = new Set(['AAA|2026-12-20', 'BBB|2026-12-21'])
    expect(judgeRead({ state: held, listed: [row(0)], answered, now: NOW, token })).toEqual({ kind: 'apply', ended: held, accepted: null })
    const twelve = Array.from({ length: 12 }, (_, i) => row(i))
    const out = judgeRead({ state: held, listed: twelve, answered, now: NOW, token })
    expect(out.kind).toBe('refuse')
    if (out.kind === 'refuse') {
      expect(out.ended).toBe(held)
      expect(out).toMatchObject({ opened: true, lacking: 12, listed: 12 })
      expect(out.state).toEqual({ token: 'new000000000', since: NOW.toISOString(), keys: twelve.map((r) => `${r.ticker}|${r.effectiveOn}`).sort(), listed: 12, missing: 12, askedAt: null, answer: null, answeredAt: null })
    }
  })

  test('with no state the check is ten listed keys and more than half lacking', () => {
    const lacking = (n: number, of: number) => judgeRead({ state: null, listed: Array.from({ length: of }, (_, i) => row(i)), answered: new Set(Array.from({ length: of - n }, (_, i) => `T${i}|2026-12-20`)), now: NOW, token }).kind
    expect(lacking(6, 10)).toBe('refuse')
    expect(lacking(5, 10)).toBe('apply')
    expect(lacking(9, 9)).toBe('apply')
  })
})

describe('examplesFrom', () => {
  test('five at most: tracked tickers first, then by day, then ticker', () => {
    const keys = ['E|2026-12-22', 'D|2026-12-20', 'C|2026-12-21', 'B|2026-12-20', 'A|2026-12-23', 'F|2026-12-19']
    expect(examplesFrom(keys, ['A', 'E'])).toEqual([
      { ticker: 'E', effectiveOn: '2026-12-22' }, { ticker: 'A', effectiveOn: '2026-12-23' }, { ticker: 'F', effectiveOn: '2026-12-19' },
      { ticker: 'B', effectiveOn: '2026-12-20' }, { ticker: 'D', effectiveOn: '2026-12-20' },
    ])
    expect(examplesFrom(keys, [])).toHaveLength(5)
  })
})
