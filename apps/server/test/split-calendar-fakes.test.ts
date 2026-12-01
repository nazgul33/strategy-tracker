import { describe, test, expect } from 'bun:test'
import { makePriceBarFake } from './price-bar-fakes'
import { makeSplitCalendarFake } from './split-calendar-fakes'
import { calendarSplit, splitCalendarCases } from './split-calendar-cases'

describe('the split calendar fake behaves as the real repository does', () => {
  let f: ReturnType<typeof makeSplitCalendarFake>
  let seq = 0
  const fresh = () => { f = makeSplitCalendarFake() }
  fresh()

  test('isEmpty is true for an empty list', async () => {
    fresh()
    expect(await f.splitCalendarRepo.isEmpty()).toBe(true)
  })

  splitCalendarCases(() => ({
    repo: f.splitCalendarRepo,
    ticker: () => `SC${seq++}`,
    age: async (id) => {
      const row = f.rows.find((r) => r.id === id)!
      row.firstSeenAt -= 3_600_000
      row.lastSeenAt -= 3_600_000
    },
  }))

  test('seed adds rows with defaults and the next ids; the list is writable', async () => {
    fresh()
    f.seed([{ ticker: 'AAA', effectiveOn: '2026-12-10' }, { ticker: 'BBB', effectiveOn: '2026-12-11', missed: 2, dismissedAt: 5 }])
    expect(f.rows.map((r) => r.id)).toEqual([1, 2])
    expect(await f.splitCalendarRepo.get(1)).toMatchObject({ ticker: 'AAA', numerator: 2, denominator: 1, source: 'nasdaq', missed: 0, dismissedAt: null })
    expect(await f.splitCalendarRepo.get(2)).toMatchObject({ missed: 2, dismissedAt: 5 })
    await f.splitCalendarRepo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit('CCC', '2026-12-12')])
    expect(f.rows.map((r) => r.id)).toEqual([1, 2, 3])
    f.rows.length = 0
    expect(await f.splitCalendarRepo.isEmpty()).toBe(true)
  })

  test('the clock is injectable', async () => {
    const at = { now: 1_800_000_000_000 }
    const clocked = makeSplitCalendarFake(() => at.now)
    await clocked.splitCalendarRepo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit('AAA', '2026-12-10')])
    at.now += 5_000
    await clocked.splitCalendarRepo.dismiss(1)
    expect(clocked.rows[0]).toMatchObject({ firstSeenAt: 1_800_000_000_000, lastSeenAt: 1_800_000_000_000, dismissedAt: 1_800_000_005_000 })
  })
})

describe('asked_at of the price bar fake', () => {
  const evidence = { compared: 10, differed: 10, factorPpm: 500_000, through: null }
  const setup = async () => {
    const f = makePriceBarFake(() => [], () => 1_800_000_000_000)
    await f.priceBarRepo.tickers.ensure('AAA', 'owner')
    await f.priceBarRepo.tickers.hold('AAA', evidence)
    return f.priceBarRepo
  }
  const row = async (bars: Awaited<ReturnType<typeof setup>>) => (await bars.status())[0]!

  test('markAsked stamps it on status and get; no row, nothing', async () => {
    const bars = await setup()
    expect((await row(bars)).askedAt).toBeNull()
    await bars.tickers.markAsked('aaa')
    expect((await row(bars)).askedAt).toBe(1_800_000_000_000)
    expect((await bars.tickers.get('AAA'))!.askedAt).toBe(1_800_000_000_000)
    await bars.tickers.markAsked('ZZZ')
    expect(await bars.tickers.get('ZZZ')).toBeNull()
  })

  test('release and restart clear it', async () => {
    const bars = await setup()
    await bars.tickers.markAsked('AAA')
    await bars.tickers.release('AAA')
    expect((await row(bars)).askedAt).toBeNull()
    await bars.tickers.hold('AAA', evidence)
    await bars.tickers.markAsked('AAA')
    expect(await bars.restart('AAA', '2026-12-16')).toBe('restarted')
    expect((await row(bars)).askedAt).toBeNull()
  })

  test('a hold on a held ticker leaves it; a hold on a ticker that is not held clears an old one', async () => {
    const f = makePriceBarFake(() => [])
    await f.priceBarRepo.tickers.ensure('AAA', 'owner')
    await f.priceBarRepo.tickers.hold('AAA', evidence)
    await f.priceBarRepo.tickers.markAsked('AAA')
    await f.priceBarRepo.tickers.hold('AAA', evidence)
    expect((await f.priceBarRepo.status())[0]!.askedAt).not.toBeNull()
    f.tickerRows.get('AAA')!.heldAt = null
    await f.priceBarRepo.tickers.hold('AAA', evidence)
    expect((await f.priceBarRepo.status())[0]!.askedAt).toBeNull()
  })

  test('status and get answer restartedOn, null until a restart', async () => {
    const bars = await setup()
    expect((await row(bars)).restartedOn).toBeNull()
    expect((await bars.tickers.get('AAA'))!.restartedOn).toBeNull()
    await bars.restart('AAA', '2026-12-16')
    expect((await row(bars)).restartedOn).toBe('2026-12-16')
    expect((await bars.tickers.get('AAA'))!.restartedOn).toBe('2026-12-16')
  })
})
