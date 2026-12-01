import { describe, expect, spyOn, test } from 'bun:test'
import { SPLIT_CALENDAR_READ_AT } from '../src/pipeline/split-calendar'
import { listed, setup } from './split-calendar-fixture'

// Today is Wednesday 2026-12-16 in New York. The table lists `stored` upcoming entries (one ticker each, missed 0) and the next
// answer lists the first `listedCount` of them.
async function afterAnswer(stored: number, listedCount: number, o: { dated?: string } = {}) {
  const t = await setup()
  const tickers = Array.from({ length: stored }, (_, i) => `T${i}`)
  t.cal.seed(tickers.map((ticker) => ({ ticker, effectiveOn: o.dated ?? '2026-12-20' })))
  t.script.answer = [...tickers.slice(0, listedCount).map((x) => listed(x, o.dated ?? '2026-12-20')), listed('ZZZ', '2027-03-01')]
  const error = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const out = await t.run()
    return { t, out, lines: error.mock.calls.map((c) => c.join(' ')) }
  } finally {
    error.mockRestore()
  }
}

describe('a read that lacks most of the upcoming entries', () => {
  test('10 stored and 6 lacking is failed: nothing is applied, no read time is stored, one line names the two counts', async () => {
    const { t, out, lines } = await afterAnswer(10, 4)
    expect(out).toBe('failed')
    expect(t.cal.rows.map((r) => r.missed)).toEqual(Array(10).fill(0))
    expect(t.cal.rows.some((r) => r.ticker === 'ZZZ')).toBe(false)
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBeUndefined()
    expect(lines).toEqual(['[split-calendar] read refused: the answer lacks 6 of the 10 upcoming entries the last answers listed; nothing applied'])
  })

  test('10 stored and 5 lacking is applied: the five count a miss and the read time is stored', async () => {
    const { t, out, lines } = await afterAnswer(10, 5)
    expect(out).toEqual({ rows: 6, announced: 0 })
    expect(t.cal.rows.filter((r) => r.ticker !== 'ZZZ').map((r) => r.missed)).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1])
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBeDefined()
    expect(lines).toEqual([])
  })

  test('9 stored and all lacking is applied, as a short list always was', async () => {
    const { t, out } = await afterAnswer(9, 0)
    expect(out).toEqual({ rows: 1, announced: 0 })
    expect(t.cal.rows.filter((r) => r.ticker !== 'ZZZ').map((r) => r.missed)).toEqual(Array(9).fill(1))
  })

  test('only the entries dated today or later count: ten that are past, all lacking, are applied', async () => {
    const { t, out } = await afterAnswer(10, 0, { dated: '2026-12-15' })
    expect(out).toEqual({ rows: 1, announced: 0 })
    expect(t.cal.rows.filter((r) => r.ticker !== 'ZZZ').map((r) => r.missed)).toEqual(Array(10).fill(1))
  })

  test('an entry that already missed is not one the last answers listed: with 13 stored and 3 of them already missed, 6 lacking of the 10 that count is refused', async () => {
    const refused = await setup()
    const tickers = Array.from({ length: 13 }, (_, i) => `T${i}`)
    const rows = refused.cal.seed(tickers.map((ticker, i) => ({ ticker, effectiveOn: '2026-12-20', missed: i < 3 ? 1 : 0 })))
    refused.script.answer = [...tickers.slice(3, 7).map((x) => listed(x, '2026-12-20')), listed('ZZZ', '2027-03-01')]
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await refused.run()).toBe('failed')
      expect(error.mock.calls.map((c) => c.join(' '))).toEqual(['[split-calendar] read refused: the answer lacks 6 of the 10 upcoming entries the last answers listed; nothing applied'])
    } finally {
      error.mockRestore()
    }
    expect(rows.map((r) => r.missed)).toEqual([1, 1, 1, ...Array(10).fill(0)])
  })

  test('a failed read leaves the board as it was: the stale judgement still follows the earlier read', async () => {
    const t = await setup()
    t.f.settings[SPLIT_CALENDAR_READ_AT] = '2026-12-15T09:15:00.000Z'
    t.cal.seed(Array.from({ length: 10 }, (_, i) => ({ ticker: `T${i}`, effectiveOn: '2026-12-20' })))
    t.script.answer = [listed('T0', '2026-12-20')]
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await t.run()).toBe('failed')
    } finally {
      error.mockRestore()
    }
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe('2026-12-15T09:15:00.000Z')
  })
})
