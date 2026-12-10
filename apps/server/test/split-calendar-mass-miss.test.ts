import { describe, expect, test } from 'bun:test'
import { SPLIT_CALENDAR_REFUSAL } from '../src/domain/split-calendar-refusal'
import { SPLIT_CALENDAR_READ_AT, readCalendar } from '../src/pipeline/split-calendar'
import { at, listed } from './split-calendar-fixture'
import { questions, setupRefusal } from './split-calendar-refusal-fixture'

// Today is Wednesday 2026-12-16 in New York. The table lists `stored` upcoming entries (one ticker each, missed 0) and the next
// answer lists the first `listedCount` of them.
async function afterAnswer(stored: number, listedCount: number, o: { dated?: string } = {}) {
  const t = await setupRefusal()
  t.store(stored, listedCount, o.dated)
  const { out, lines } = await t.quiet(() => t.run())
  return { t, out, lines }
}

const REFUSED = (lacks: number, of: number, held: number) =>
  `[split-calendar] read refused: the answer lacks ${lacks} of the ${of} upcoming entries the last answers listed (held: ${held}); nothing applied, waiting for the owner`
const ENDED = 'Split calendar: the splits that went missing on 2026-12-16 are listed again; the list is read as usual and no answer is needed any more.'
const APPLIED = 'Split calendar: the new list you accepted is applied.'

describe('a read that lacks most of the upcoming entries', () => {
  test('the first mass miss stores nothing and opens a state with the lacking keys and one question', async () => {
    const { t, out, lines } = await afterAnswer(10, 4)
    expect(out).toBe('refused')
    expect(t.cal.rows.map((r) => r.missed)).toEqual(Array(10).fill(0))
    expect(t.cal.rows.some((r) => r.ticker === 'ZZZ')).toBe(false)
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBeUndefined()
    expect(lines).toEqual([REFUSED(6, 10, 6)])
    const state = t.state()!
    expect(state.keys).toEqual(['T4', 'T5', 'T6', 'T7', 'T8', 'T9'].map((x) => `${x}|2026-12-20`))
    expect(state).toMatchObject({ listed: 10, missing: 6, answer: null, answeredAt: null, since: FOUR_15_ISO })
    expect(state.token).toMatch(/^[0-9a-f]{12}$/)
    expect(state.askedAt).toBe(FOUR_15_ISO)
    expect(t.sends).toHaveLength(1)
    expect(t.sends[0]!.text).toStartWith('⚠️ Split calendar: the newest list lacks 6 of the 10 upcoming splits it listed before, for example T4 2026-12-20, T5 2026-12-20, T6 2026-12-20, T7 2026-12-20, T8 2026-12-20 and 1 more.')
    expect(t.sends[0]!.extra).toEqual({
      reply_markup: { inline_keyboard: [[
        { text: 'Accept the new list', callback_data: `sc:a:${state.token}` },
        { text: 'Keep refusing', callback_data: `sc:k:${state.token}` },
      ]] },
    })
  })

  test('the same answer again keeps the state and its token, refreshes missing, and asks nothing', async () => {
    const { t } = await afterAnswer(10, 4)
    const first = t.state()!
    t.script.answer = [...Array.from({ length: 5 }, (_, i) => listed(`T${i}`, '2026-12-20')), listed('ZZZ', '2027-03-01')] // one held key is listed again
    const { out, lines } = await t.quiet(() => t.run())
    expect(out).toBe('refused')
    expect(lines).toEqual([REFUSED(5, 10, 5)])
    expect(t.state()).toEqual({ ...first, missing: 5 })
    expect(questions(t.sends)).toHaveLength(1)
    expect(t.cal.rows.map((r) => r.missed)).toEqual(Array(10).fill(0))
  })

  test('a read that lacks one held key, even one dated before today, is refused', async () => {
    const { t } = await afterAnswer(10, 4)
    const first = t.state()!
    t.clock.now = at('09:15', '2026-12-22') // the held keys' day has passed
    t.script.answer = Array.from({ length: 9 }, (_, i) => listed(`T${i}`, '2026-12-20')) // T9 only is lacking
    const { out } = await t.quiet(() => t.run())
    expect(out).toBe('refused')
    expect(t.state()).toEqual({ ...first, missing: 1 })
    expect(t.cal.rows.map((r) => r.missed)).toEqual(Array(10).fill(0))
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBeUndefined()
  })

  test('a read listing every held key closes the state with one calendar-refusal-ended and is applied', async () => {
    const { t } = await afterAnswer(10, 4)
    t.script.answer = Array.from({ length: 10 }, (_, i) => listed(`T${i}`, '2026-12-20'))
    t.clock.now = at('17:15')
    const { out, lines } = await t.quiet(() => t.run())
    expect(out).toEqual({ rows: 10, announced: 0 })
    expect(lines).toEqual([])
    expect(t.stored()).toBe('')
    expect(t.state()).toBeNull()
    expect(t.sends.map((s) => s.text).slice(1)).toEqual([ENDED])
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe('2026-12-16T17:15:00.000Z')
  })

  test('listing every held key but dropping most of the others replaces the state: a new token, a new question', async () => {
    const t = await setupRefusal()
    const held = Array.from({ length: 12 }, (_, i) => `H${i}`)
    const others = Array.from({ length: 10 }, (_, i) => `A${i}`)
    t.cal.seed(held.map((ticker) => ({ ticker, effectiveOn: '2026-12-18' as never })))
    t.cal.seed(others.map((ticker) => ({ ticker, effectiveOn: '2026-12-30' as never })))
    t.script.answer = others.map((x) => listed(x, '2026-12-30'))
    await t.quiet(() => t.run()) // lacks the 12 held ones of the 22 listed
    const first = t.state()!
    expect(first.keys).toHaveLength(12)
    t.clock.now = at('17:15', '2026-12-22') // the held ones are past: only the 10 others count as listed
    t.script.answer = [...held.map((x) => listed(x, '2026-12-18')), ...others.slice(6).map((x) => listed(x, '2026-12-30'))] // the 6 others dropped
    const { out } = await t.quiet(() => t.run())
    expect(out).toBe('refused')
    const next = t.state()!
    expect(next.token).not.toBe(first.token)
    expect(next.keys).toEqual(others.slice(0, 6).map((x) => `${x}|2026-12-30`))
    expect(next).toMatchObject({ listed: 10, missing: 6, answer: null })
    expect(t.sends.map((s) => s.text.startsWith('⚠️'))).toEqual([true, true]) // the first question, the second question: no ended message in between
    expect(t.sends.some((s) => s.text === ENDED)).toBe(false)
    expect(questions(t.sends)).toHaveLength(2)
    expect(t.cal.rows.map((r) => r.missed)).toEqual(Array(22).fill(0))
  })

  test('with the answer accept the read skips the check, every missing split gains one miss, the read time is stored and the state is gone; the next read lacking the same splits opens no state; one lacking ten or more others does', async () => {
    const { t } = await afterAnswer(10, 4)
    t.f.settings[SPLIT_CALENDAR_REFUSAL] = JSON.stringify({ ...t.state()!, answer: 'accept', answeredAt: FOUR_15_ISO })
    t.clock.now = at('17:15')
    const { out, lines } = await t.quiet(() => readCalendar(t.deps, true))
    expect(out).toEqual({ result: { rows: 5, announced: 0 }, lacked: 6 })
    expect(lines).toEqual([])
    expect(t.cal.rows.filter((r) => r.ticker !== 'ZZZ').map((r) => r.missed)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1, 1])
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe('2026-12-16T17:15:00.000Z')
    expect(t.stored()).toBe('')
    expect(t.sends).toHaveLength(1) // the question only: a press has its reply, no applied message

    expect((await t.quiet(() => t.run())).out).toEqual({ rows: 5, announced: 0 }) // the six are listed with missed 1 now: no new state
    expect(t.state()).toBeNull()
    expect(t.cal.rows.filter((r) => r.ticker !== 'ZZZ').map((r) => r.missed)).toEqual([0, 0, 0, 0, 2, 2, 2, 2, 2, 2])

    t.cal.seed(Array.from({ length: 12 }, (_, i) => ({ ticker: `V${i}`, effectiveOn: '2026-12-24' as never })))
    expect((await t.quiet(() => t.run())).out).toBe('refused')
    expect(t.state()!.keys).toHaveLength(12)
  })

  test('an acceptance stored by a press whose read failed is applied by the next complete read, with one calendar-refusal-applied', async () => {
    const { t } = await afterAnswer(10, 4)
    t.f.settings[SPLIT_CALENDAR_REFUSAL] = JSON.stringify({ ...t.state()!, answer: 'accept', answeredAt: FOUR_15_ISO })
    t.script.fail = true
    expect((await t.quiet(() => readCalendar(t.deps, true))).out).toEqual({ result: 'failed', lacked: 0 })
    expect(t.state()!.answer).toBe('accept')
    expect(t.cal.rows.map((r) => r.missed)).toEqual(Array(10).fill(0))
    t.script.fail = false
    const { out } = await t.quiet(() => t.run())
    expect(out).toEqual({ rows: 5, announced: 0 })
    expect(t.stored()).toBe('')
    expect(t.sends.map((s) => s.text).slice(1)).toEqual([APPLIED])
  })
})

const FOUR_15_ISO = '2026-12-16T09:15:00.000Z'

describe('a read that lacks few of the upcoming entries, or few of them upcoming', () => {
  test('10 stored and 5 lacking is applied: the five count a miss and the read time is stored', async () => {
    const { t, out, lines } = await afterAnswer(10, 5)
    expect(out).toEqual({ rows: 6, announced: 0 })
    expect(t.cal.rows.filter((r) => r.ticker !== 'ZZZ').map((r) => r.missed)).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1])
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBeDefined()
    expect(lines).toEqual([])
    expect(t.state()).toBeNull()
    expect(t.sends).toEqual([])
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
    const t = await setupRefusal()
    const tickers = Array.from({ length: 13 }, (_, i) => `T${i}`)
    const rows = t.cal.seed(tickers.map((ticker, i) => ({ ticker, effectiveOn: '2026-12-20' as never, missed: i < 3 ? 1 : 0 })))
    t.script.answer = [...tickers.slice(3, 7).map((x) => listed(x, '2026-12-20')), listed('ZZZ', '2027-03-01')]
    const { out, lines } = await t.quiet(() => t.run())
    expect(out).toBe('refused')
    expect(lines).toEqual([REFUSED(6, 10, 6)])
    expect(rows.map((r) => r.missed)).toEqual([1, 1, 1, ...Array(10).fill(0)])
  })

  test('a refused read leaves the board as it was: the stale judgement still follows the earlier read', async () => {
    const t = await setupRefusal()
    t.f.settings[SPLIT_CALENDAR_READ_AT] = '2026-12-15T09:15:00.000Z'
    t.cal.seed(Array.from({ length: 10 }, (_, i) => ({ ticker: `T${i}`, effectiveOn: '2026-12-20' as never })))
    t.script.answer = [listed('T0', '2026-12-20')]
    expect((await t.quiet(() => t.run())).out).toBe('refused')
    expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe('2026-12-15T09:15:00.000Z')
  })
})
