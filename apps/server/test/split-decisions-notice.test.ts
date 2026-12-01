import { describe, expect, test } from 'bun:test'
import { quietly } from './split-recorder-fixture'
import { FOUR_33, setup } from './split-decisions-notice-fixture'
import { listed } from './split-calendar-fixture'
import { notifySplitDecisions } from '../src/wire/split-decisions-notice'

const WHERE = 'Decide on the Settings page ("Needs your decision").'
const PRICES = (t: string) => `Price candles for ${t} are not being stored: the provider's prices changed and neither a reported split nor the split calendar explains it. ${WHERE}`
const NOT_SEEN = (t: string, ratio: string, date: string) => `The split calendar listed ${t} ${ratio} for ${date}; the price provider shows neither a report nor a price change. ${WHERE}`
const DIFFER = (t: string, cal: string, date: string, rec: string) => `${t}: the split calendar lists ${cal} for ${date}; the price provider reported ${rec}, which is what is recorded. ${WHERE}`
const withoutDaily = (sent: string[]) => sent.filter((m) => m.includes('Decide on the Settings page') && !m.startsWith('Waiting') && !m.includes('Nothing to do') && !m.includes('\n'))

// one of each item: AAA is not seen, BBB's ratios differ, CCC's hold has nothing to explain it
async function threeItems(o: Parameters<typeof setup>[0] = {}) {
  const t = await setup({ owner: ['AAA', 'BBB', 'CCC'], ...o })
  await t.seed('AAA')
  const notSeen = t.entry('AAA', '2026-12-10')
  await t.seed('BBB')
  const differs = t.entry('BBB', '2026-12-10')
  t.f.priceSplits.push({ ticker: 'BBB', effectiveOn: '2026-12-10', numerator: 3, denominator: 2, source: 'provider', recordedAt: 'x' })
  await t.hold('CCC', null, null)
  return { ...t, notSeen, differs }
}

describe('the message of a decision that opens', () => {
  test('each open item is told once, with its text and its mark, after a candle run', async () => {
    const t = await threeItems()
    await t.run()
    expect(withoutDaily(t.sent)).toEqual([
      PRICES('CCC'),
      NOT_SEEN('AAA', '2-for-1', '2026-12-10'),
      DIFFER('BBB', '2-for-1', '2026-12-10', '3-for-2'),
    ])
    expect(t.f.notifications.filter((n) => n.text.includes(WHERE))).toHaveLength(4) // the three and the held line of the daily message
    expect(t.notSeen.askedAt).not.toBeNull()
    expect(t.differs.askedAt).not.toBeNull()
    expect((await t.bars.priceBarRepo.tickers.get('CCC'))!.askedAt).not.toBeNull()
  })

  test('not told again by the next runs of the day or by the next day\'s; the daily message still names the open items', async () => {
    const t = await threeItems()
    await t.run()
    const first = t.sent.length
    t.at('10:03', '2026-12-16')
    await t.run()
    expect(t.sent).toHaveLength(first)
    t.at('09:33', '2026-12-17')
    await t.run()
    const next = t.sent.slice(first)
    expect(next).toHaveLength(1) // the daily message only
    expect(next[0]).toContain('AAA (calendar), BBB (calendar)')
  })

  test('a broadcast that recorded nothing writes no mark, and the next run tells again', async () => {
    const t = await threeItems()
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    await quietly(() => t.run())
    expect(t.notSeen.askedAt).toBeNull()
    expect(t.differs.askedAt).toBeNull()
    expect((await t.bars.priceBarRepo.tickers.get('CCC'))!.askedAt).toBeNull()

    t.f.repos.notificationRepo.insert = insert
    const before = t.sent.length // sent to the chat though not recorded
    t.at('10:03', '2026-12-16')
    await t.run()
    expect(withoutDaily(t.sent.slice(before))).toEqual([PRICES('CCC'), NOT_SEEN('AAA', '2-for-1', '2026-12-10'), DIFFER('BBB', '2-for-1', '2026-12-10', '3-for-2')])
    expect(t.notSeen.askedAt).not.toBeNull()
    expect((await t.bars.priceBarRepo.tickers.get('CCC'))!.askedAt).not.toBeNull()
  })

  test('a message that cannot be sent to the chat is still recorded, so the item is marked', async () => {
    const t = await threeItems()
    t.deps.send = async () => { throw new Error('telegram down') }
    await quietly(() => t.run())
    expect(t.notSeen.askedAt).not.toBeNull()
  })

  test('a hold something explains is told on the day its explanation runs out, not before; a new hold is asked about again', async () => {
    const t = await setup({ owner: ['CCC'] })
    const askedAt = async () => (await t.bars.priceBarRepo.tickers.get('CCC'))!.askedAt
    const told = () => t.sent.filter((m) => m.split('\n').includes(PRICES('CCC'))).length
    await t.hold('CCC') // kept 12-14: an entry of 12-15 explains it through 12-22
    t.entry('CCC', '2026-12-15')
    await t.run()
    t.at('09:33', '2026-12-22')
    await t.run()
    expect(await askedAt()).toBeNull()
    expect(told()).toBe(0)
    t.at('09:33', '2026-12-23')
    await t.run()
    expect(await askedAt()).not.toBeNull()
    expect(told()).toBe(2) // the daily message names it too
    await t.bars.priceBarRepo.restart('CCC', '2026-12-23')
    await t.bars.priceBarRepo.tickers.hold('CCC', { compared: 30, differed: 30, factorPpm: 900_000, through: '2026-12-22' })
    expect(await askedAt()).toBeNull()
    t.at('10:03', '2026-12-23')
    await t.run()
    expect(await askedAt()).not.toBeNull()
    expect(told()).toBe(3)
  })

  test('an item of a ticker the job does not collect is not told; a dismissed, gone, watched or acknowledged one never is', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    await t.seed('OLD')
    t.entry('OLD', '2026-12-10')
    t.entry('AAA', '2026-12-10', { dismissedAt: 1 })
    t.entry('AAA', '2026-12-02', { missed: 2 })
    t.entry('AAA', '2026-12-09', { askAfter: '2026-12-20' })
    const differs = t.entry('AAA', '2026-11-30', { acknowledgedAt: 1 })
    t.f.priceSplits.push({ ticker: 'AAA', effectiveOn: '2026-11-30', numerator: 3, denominator: 1, source: 'provider', recordedAt: 'x' })
    await t.run()
    expect(t.sent).toEqual([])
    expect(differs.askedAt).toBeNull()
  })

  test('a watched item is told once more on the day it reopens, and not before', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    const e = t.entry('AAA', '2026-12-10')
    const told = () => t.sent.filter((m) => m === NOT_SEEN('AAA', '2-for-1', '2026-12-10')).length
    await t.run()
    expect(told()).toBe(1)
    // "Keep watching" on 12-16: asked again after five trading days, 12-23
    await t.cal.splitCalendarRepo.watch(e.id, '2026-12-23')
    expect(e.askedAt).toBeNull()
    for (const [time, date] of [['10:03', '2026-12-16'], ['09:33', '2026-12-17'], ['09:33', '2026-12-22']] as const) {
      t.at(time, date)
      await t.run()
      expect(told()).toBe(1)
    }
    t.at('09:33', '2026-12-23')
    await t.run()
    expect(told()).toBe(2)
    expect(e.askedAt).not.toBeNull()
    t.at('10:03', '2026-12-23')
    await t.run()
    t.at('09:33', '2026-12-24')
    await t.run()
    expect(told()).toBe(2)
  })

  test('the Korean texts when the digest language is ko, each ending where to decide', async () => {
    const t = await threeItems({ lang: 'ko' })
    await t.run()
    const told = t.sent.filter((m) => !m.includes('\n') && m.endsWith('설정 페이지의 "결정이 필요한 항목"에서 결정하세요.'))
    expect(told).toHaveLength(3)
    expect(told.some((m) => m.includes('2대 1') && m.includes('AAA'))).toBe(true)
    expect(told.some((m) => m.includes('3대 2') && m.includes('BBB'))).toBe(true)
  })

  test('an entry whose ratio could not be read is told with the text as given', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    t.entry('AAA', '2026-12-10', { numerator: null, denominator: null, ratioText: '5 : x' })
    await t.run()
    expect(withoutDaily(t.sent)).toEqual([NOT_SEEN('AAA', 'a split ("5 : x")', '2026-12-10')])
  })

  test('a board that cannot be read is logged, nothing is marked, and the run answers its counts', async () => {
    const t = await threeItems()
    t.deps.splitCalendar!.repo.listForTickers = async () => { throw new Error('calendar down') }
    const { out } = await quietly(() => t.run())
    expect(out).toMatchObject({ tickers: 3 })
    expect(t.notSeen.askedAt).toBeNull()
  })

  test('with no calendar deps nothing is told and nothing throws', async () => {
    const t = await threeItems()
    t.deps.splitCalendar = undefined
    await t.run()
    expect(t.notSeen.askedAt).toBeNull()
    expect(t.differs.askedAt).toBeNull()
    expect((await t.bars.priceBarRepo.tickers.get('CCC'))!.askedAt).toBeNull()
  })
})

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
