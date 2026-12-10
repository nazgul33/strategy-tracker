import { describe, expect, test } from 'bun:test'
import { t as text } from '@st/telegram/i18n'
import { answerRefusal } from '../src/pipeline/split-calendar-refusal'
import { listed } from './split-calendar-fixture'
import { setupRefusal } from './split-calendar-refusal-fixture'

/** Ten stored entries, the next answer lists two of them: the first read refuses (missing 8) and sends the question. */
async function refusing() {
  const t = await setupRefusal()
  const tickers = t.store(10, 2)
  expect((await t.quiet(() => t.run())).out).toBe('refused')
  const opened = t.state()!
  const press = (kind: 'accept' | 'keep', token = opened.token) => t.quiet(() => answerRefusal(t.deps, token, kind)).then((r) => r.out)
  return { ...t, tickers, opened, press }
}

describe('the owner answers a refused split calendar', () => {
  test('keep stores the answer and its time; a second keep answers kept again', async () => {
    const t = await refusing()
    expect(await t.press('keep')).toEqual({ result: 'kept' })
    expect(t.state()).toMatchObject({ token: t.opened.token, answer: 'keep', answeredAt: '2026-12-16T09:15:00.000Z' })
    t.clock.now = new Date('2026-12-16T10:00:00Z')
    const first = t.stored()
    expect(await t.press('keep')).toEqual({ result: 'kept' })
    expect(t.stored()).toBe(first)
    expect(t.asked).toHaveLength(1)
  })

  test('accept stores the answer, runs one fresh read at once, applies it in full and answers accepted with the count it lacked', async () => {
    const t = await refusing()
    const before = t.asked.length
    const sentBefore = t.sends.length
    expect(await t.press('accept')).toEqual({ result: 'accepted', missing: 8 })
    expect(t.asked.length).toBe(before + 1)
    expect(t.cal.rows.filter((r) => t.tickers.includes(r.ticker) && r.missed === 1)).toHaveLength(8)
    expect(t.cal.rows.filter((r) => t.tickers.includes(r.ticker) && r.missed === 0)).toHaveLength(2)
    expect(t.stored()).toBe('')
    expect(t.sends.slice(sentBefore).map((s) => s.text)).not.toContain(text('calendar-refusal-applied', 'en'))
  })

  test('accept whose read fails answers accepted-later; the next complete read applies it with one calendar-refusal-applied', async () => {
    const t = await refusing()
    t.script.fail = true
    expect(await t.press('accept')).toEqual({ result: 'accepted-later' })
    expect(t.state()).toMatchObject({ token: t.opened.token, answer: 'accept', answeredAt: '2026-12-16T09:15:00.000Z' })
    expect(t.cal.rows.filter((r) => r.missed > 0)).toHaveLength(0)
    t.script.fail = false
    expect((await t.quiet(() => t.run())).out).toMatchObject({ rows: 3 })
    expect(t.stored()).toBe('')
    expect(t.cal.rows.filter((r) => r.missed === 1)).toHaveLength(8)
    expect(t.sends.filter((s) => s.text === text('calendar-refusal-applied', 'en'))).toHaveLength(1)
  })

  test('a made-up token is stale (newer); no state is stale (none)', async () => {
    const t = await refusing()
    const stored = t.stored()
    expect(await t.press('accept', 'abcdef012345')).toEqual({ result: 'stale', none: false })
    expect(await t.press('keep', 'abcdef012345')).toEqual({ result: 'stale', none: false })
    expect(t.stored()).toBe(stored)
    expect(t.asked).toHaveLength(1)
    t.f.settings.splitCalendarRefusal = ''
    expect(await t.press('keep')).toEqual({ result: 'stale', none: true })
    expect(await t.press('accept')).toEqual({ result: 'stale', none: true })
    expect(t.asked).toHaveLength(1)
  })

  test('accept pressed twice: the second waits, then is stale with none; one fetch only', async () => {
    const t = await refusing()
    const before = t.asked.length
    const both = await t.quiet(() => Promise.all([answerRefusal(t.deps, t.opened.token, 'accept'), answerRefusal(t.deps, t.opened.token, 'accept')]))
    expect(both.out).toEqual([{ result: 'accepted', missing: 8 }, { result: 'stale', none: true }])
    expect(t.asked.length).toBe(before + 1)
  })

  test('a press during a read waits for it, then answers on the state that read left', async () => {
    const t = await refusing()
    t.script.answer = [...t.tickers.map((x) => listed(x, '2026-12-20')), listed('ZZZ', '2027-03-01')] // the next read lists every held split again: it ends the state
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => { open = resolve })
    const fetch = t.splitCalendar.fetch
    t.splitCalendar.fetch = async (from) => { await gate; return fetch(from) }
    const order: string[] = []
    const read = t.quiet(() => t.run()).then((r) => { order.push('read'); return r.out })
    const press = answerRefusal(t.deps, t.opened.token, 'keep').then((r) => { order.push('press'); return r })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(order).toEqual([])
    expect(t.state()).toMatchObject({ token: t.opened.token, answer: null })
    open()
    await read
    expect(await press).toEqual({ result: 'stale', none: true })
    expect(order).toEqual(['read', 'press'])
    expect(t.stored()).toBe('')
  })
})
