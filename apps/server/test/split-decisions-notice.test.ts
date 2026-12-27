import { describe, expect, test } from 'bun:test'
import { quietly } from './split-recorder-fixture'
import { DIFFER, NOT_SEEN, PRICES, setup, WHERE, withoutDaily } from './split-decisions-notice-fixture'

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

  test('a restored entry\'s not-seen item is sent again', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    const e = t.entry('AAA', '2026-12-10')
    const told = () => t.sent.filter((m) => m === NOT_SEEN('AAA', '2-for-1', '2026-12-10')).length
    await t.run()
    expect(told()).toBe(1)
    expect(e.askedAt).not.toBeNull()

    await t.cal.splitCalendarRepo.dismiss(e.id)
    t.at('10:03', '2026-12-16')
    await t.run()
    expect(told()).toBe(1)

    await t.cal.splitCalendarRepo.restore(e.id)
    expect(e.askedAt).toBeNull()
    t.at('10:33', '2026-12-16')
    await t.run()
    expect(told()).toBe(2)
    expect(e.askedAt).not.toBeNull()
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

describe('the wording of the messages', () => {
  // AAA's entry of 12-10 is not seen when the job runs on 12-16; its bound is the fifth trading day before it, 12-03
  test.each([
    ['a ticker started again on or after the bound says so', '2026-12-03',
      `The split calendar listed AAA 2-for-1 for 2026-12-10; the price provider has not reported it, and this ticker's candles were started again on 2026-12-03 after its prices changed. ${WHERE}`],
    ['a ticker never started again does not', null, NOT_SEEN('AAA', '2-for-1', '2026-12-10')],
  ])('a not-seen item: %s', async (_, restartedOn, text) => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    t.entry('AAA', '2026-12-10')
    t.bars.tickerRows.get('AAA')!.restartedOn = restartedOn
    await t.run()
    expect(withoutDaily(t.sent)).toEqual([text])
  })

  test('the Korean texts when the digest language is ko, each ending where to decide', async () => {
    const t = await threeItems({ lang: 'ko', owner: ['AAA', 'BBB', 'CCC', 'DDD'] })
    await t.seed('DDD')
    t.entry('DDD', '2026-12-10')
    t.bars.tickerRows.get('DDD')!.restartedOn = '2026-12-09'
    await t.run()
    const told = t.sent.filter((m) => !m.includes('\n') && m.endsWith('설정 페이지의 "결정이 필요한 항목"에서 결정하세요.'))
    expect(told).toHaveLength(4)
    expect(told.some((m) => m.includes('2대 1') && m.includes('AAA'))).toBe(true)
    expect(told.some((m) => m.includes('3대 2') && m.includes('BBB'))).toBe(true)
    expect(told.some((m) => m.includes('DDD') && m.includes('2026-12-09에 다시 시작되었습니다'))).toBe(true)
  })
})
