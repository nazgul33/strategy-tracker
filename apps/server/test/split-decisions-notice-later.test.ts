import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { quietly } from './split-recorder-fixture'
import { DIFFER, FOUR_33, NOT_SEEN, setup, withoutDaily } from './split-decisions-notice-fixture'
import { listed } from './split-calendar-fixture'
import { notifySplitDecisions } from '../src/wire/split-decisions-notice'
import { deferred } from './deferred'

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
    const { promise: gate, release } = deferred()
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

const MIN = 60_000
const START = Date.parse('2026-12-16T09:33:00Z')

let clock = START
const spies: { mockRestore(): void }[] = []
afterEach(() => { while (spies.length > 0) spies.pop()!.mockRestore() })

// One untold not-seen item whose broadcast waits on a gate; each send takes the next gate of `gates`.
async function hung() {
  const t = await setup({ owner: ['AAA'] })
  await t.seed('AAA')
  const e = t.entry('AAA', '2026-12-10')
  clock = START
  spies.push(spyOn(Date, 'now').mockImplementation(() => clock))
  const logs: string[] = []
  spies.push(spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) }))
  const gates: Promise<void>[] = []
  const release: (() => void)[] = []
  let sends = 0
  t.deps.send = async () => { await gates[sends++] }
  for (let i = 0; i < 2; i++) gates.push(new Promise<void>((r) => release.push(r)))
  const sendsMade = async (n: number) => { for (let i = 0; i < 100 && sends < n; i++) await Promise.resolve() }
  return { ...t, e, logs, release, sendsMade, sends: () => sends }
}

describe('a call of notifySplitDecisions that never finished', () => {
  test('a call within 30 minutes of a running one answers 0', async () => {
    const t = await hung()
    const first = notifySplitDecisions(t.deps)
    await t.sendsMade(1)
    clock = START + 30 * MIN
    expect(await notifySplitDecisions(t.deps)).toBe(0)
    expect(t.sends()).toBe(1)
    expect(t.logs).toEqual([])
    t.release[0]!()
    expect(await first).toBe(1)
  })

  test('a hung call is taken over after 30 minutes, and the old call ending does not free the new one', async () => {
    const t = await hung()
    const first = notifySplitDecisions(t.deps)
    await t.sendsMade(1)

    clock = START + 31 * MIN
    const second = notifySplitDecisions(t.deps) // the first is still hung: this one takes over and hangs in its own send
    await t.sendsMade(2)
    expect(t.sends()).toBe(2)
    expect(t.logs).toEqual([`[split-decisions] a call from ${new Date(START).toISOString()} never finished; starting a new one`])

    t.release[0]!() // the old call ends: its finally must leave the new call's guard alone
    expect(await first).toBe(1)
    t.e.askedAt = null // the item is untold again: a call that got past the guard would send it
    clock = START + 40 * MIN
    expect(await notifySplitDecisions(t.deps)).toBe(0)
    expect(t.sends()).toBe(2)

    t.release[1]!()
    expect(await second).toBe(1)
    expect(t.e.askedAt).not.toBeNull()
    // the guard is free now: an untold item is sent by the next call
    t.e.askedAt = null
    expect(await notifySplitDecisions(t.deps)).toBe(1)
    expect(t.sends()).toBe(3)
  })
})
