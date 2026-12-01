import { describe, expect, test } from 'bun:test'
import { quietly } from './split-recorder-fixture'
import { DIFFER, FOUR_33, NOT_SEEN, setup, withoutDaily } from './split-decisions-notice-fixture'
import { listed } from './split-calendar-fixture'
import { notifySplitDecisions } from '../src/wire/split-decisions-notice'

describe('a ratio difference that follows a not-seen question about the same entry', () => {
  // AAA's entry of 12-10 is not seen and is told at 04:33 on 12-16; the provider's 3-for-2 of 12-11 is then recorded at 09:50 UTC
  async function afterNotSeen() {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    const e = t.entry('AAA', '2026-12-10')
    await t.run()
    expect(e.askedAt).toBe(FOUR_33.getTime())
    t.at('10:03', '2026-12-16')
    t.f.priceSplits.push({ ticker: 'AAA', effectiveOn: '2026-12-11', numerator: 3, denominator: 2, source: 'provider', recordedAt: 'x', recordedAtMs: Date.parse('2026-12-16T09:50:00Z') })
    return { ...t, e, differs: () => t.sent.filter((m) => m === DIFFER('AAA', '2-for-1', '2026-12-10', '3-for-2')).length }
  }

  test('is told once although the entry was asked about before, and not at the next run', async () => {
    const t = await afterNotSeen()
    await t.run()
    expect(t.differs()).toBe(1)
    expect(t.e.askedAt).toBeGreaterThan(Date.parse('2026-12-16T09:50:00Z'))
    t.at('10:33', '2026-12-16')
    await t.run()
    t.at('09:33', '2026-12-17')
    await t.run()
    expect(t.differs()).toBe(1)
    expect(t.sent.filter((m) => m.startsWith('The split calendar listed AAA')).length).toBe(1) // the not-seen message was the first and only one
  })

  test('the mark is written only when a copy was recorded; the next run tells again', async () => {
    const t = await afterNotSeen()
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    const marked = t.e.askedAt
    await quietly(() => t.run())
    expect(t.e.askedAt).toBe(marked)
    t.f.repos.notificationRepo.insert = insert
    const before = t.differs()
    t.at('10:33', '2026-12-16')
    await t.run()
    expect(t.differs()).toBe(before + 1)
    expect(t.e.askedAt).toBeGreaterThan(marked!)
  })

  test('an entry never asked about is told its ratio difference once', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    const e = t.entry('AAA', '2026-12-10')
    t.f.priceSplits.push({ ticker: 'AAA', effectiveOn: '2026-12-11', numerator: 3, denominator: 2, source: 'provider', recordedAt: 'x', recordedAtMs: Date.parse('2026-12-16T08:00:00Z') })
    await t.run()
    t.at('10:03', '2026-12-16')
    await t.run()
    expect(t.sent.filter((m) => m === DIFFER('AAA', '2-for-1', '2026-12-10', '3-for-2'))).toHaveLength(1)
    expect(t.sent.filter((m) => m.startsWith('The split calendar listed'))).toEqual([])
    expect(e.askedAt).not.toBeNull()
  })
})

describe('two callers at once', () => {
  test('a second call while the first awaits its broadcast sends nothing, and the first tells each item once', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    const e = t.entry('AAA', '2026-12-10')
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let sends = 0
    t.deps.send = async () => { sends++; await gate }
    const first = notifySplitDecisions(t.deps)
    for (let i = 0; i < 50 && sends === 0; i++) await Promise.resolve()
    expect(sends).toBe(1)
    // a second call that did not return at once would wait for the gate: give it a moment, then let everything go
    const second = await Promise.race([notifySplitDecisions(t.deps), new Promise<string>((r) => setTimeout(() => r('still going'), 50))]).finally(release)
    expect(second).toBe(0)
    expect(sends).toBe(1)
    expect(await first).toBe(1)
    expect(sends).toBe(1)
    expect(e.askedAt).not.toBeNull()
    // the guard is let go: a later call runs, and finds nothing untold
    expect(await notifySplitDecisions(t.deps)).toBe(0)
  })

  test('a call that throws lets go of the guard', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    t.entry('AAA', '2026-12-10')
    const repo = t.deps.splitCalendar!.repo
    const list = repo.listForTickers
    repo.listForTickers = async () => { throw new Error('calendar down') }
    await quietly(() => notifySplitDecisions(t.deps))
    repo.listForTickers = list
    expect(await notifySplitDecisions(t.deps)).toBe(1)
  })
})

describe('after a read of the split calendar', () => {
  test('a decision the read opens is told once, whatever the candle runs do', async () => {
    const t = await setup({ now: FOUR_33, owner: ['BBB'] })
    await t.seed('BBB')
    t.f.priceSplits.push({ ticker: 'BBB', effectiveOn: '2026-12-15', numerator: 3, denominator: 2, source: 'provider', recordedAt: 'x' })
    t.list.answer = [listed('BBB', '2026-12-15')]
    t.at('09:15', '2026-12-16')
    expect(await t.runCalendar()).toMatchObject({ rows: 1 })
    expect(t.sent).toEqual([DIFFER('BBB', '2-for-1', '2026-12-15', '3-for-2')])
    expect(t.cal.rows[0]!.askedAt).not.toBeNull()
    await t.runCalendar()
    expect(t.sent).toHaveLength(1)
    await t.run()
    expect(withoutDaily(t.sent)).toHaveLength(1)
  })

  test('a not-seen item opened by a read comes after the advance notice of a new entry', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    t.list.answer = [listed('AAA', '2026-12-10'), listed('AAA', '2026-12-30')]
    t.at('09:15', '2026-12-16')
    await t.runCalendar()
    expect(t.sent).toHaveLength(2)
    expect(t.sent[0]).toContain('Split calendar: AAA 2-for-1 on 2026-12-30.')
    expect(t.sent[1]).toBe(NOT_SEEN('AAA', '2-for-1', '2026-12-10'))
  })

  test('a failing board is logged and the read still answers', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    t.list.answer = [listed('AAA', '2026-12-10')]
    t.bars.priceBarRepo.status = async () => { throw new Error('status down') }
    const { out } = await quietly(() => t.runCalendar())
    expect(out).toMatchObject({ rows: 1 })
  })
})
