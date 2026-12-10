import { test, expect } from 'bun:test'
import { addDays } from '@st/calendar'
import type { CalendarSplit } from '@st/market-data/split-calendar'
import type { SplitCalendarRepo } from '../src/domain/repo-types'

export interface CalendarEnv {
  repo: SplitCalendarRepo
  /** A ticker no test has used. */
  ticker(): string
  /** Moves the first and the last time a row was seen one hour back. */
  age(id: number): Promise<void>
}

export const calendarSplit = (symbol: string, effectiveOn: string, over: Partial<CalendarSplit> = {}): CalendarSplit =>
  ({ symbol, effectiveOn, numerator: 2, denominator: 1, ratioText: '2 : 1', ...over })

const near = (ms: number | null) => ms !== null && Math.abs(ms - Date.now()) < 60_000

/** What `SplitCalendarRepo` does, the same cases for the real repository and its fake. */
export function splitCalendarCases(env: () => CalendarEnv): void {
  const idOf = async (ticker: string, day: string) => (await env().repo.listForTicker(ticker)).find((r) => r.effectiveOn === day)!.id

  test('applyAnswer inserts new rows with missed 0, equal first and last seen and no decision', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10', { numerator: 3, denominator: 2, ratioText: '3 : 2' })])
    const [row] = await repo.listForTicker(t)
    expect(row).toEqual({
      id: expect.any(Number), ticker: t, effectiveOn: '2026-12-10', numerator: 3, denominator: 2, ratioText: '3 : 2', source: 'nasdaq',
      firstSeenAt: expect.any(Number), lastSeenAt: row!.firstSeenAt, missed: 0,
      dismissedAt: null, askAfter: null, acknowledgedAt: null, announcedAt: null, goneToldAt: null, askedAt: null,
    })
    expect(near(row!.firstSeenAt)).toBe(true)
    expect(await repo.get(row!.id)).toEqual(row!)
    expect(await repo.get(row!.id + 100_000_000)).toBeNull()
  })

  test('a second answer with the row updates its ratio, text and last seen, and keeps first seen and every decision and told column', async () => {
    const { repo, ticker, age } = env()
    const t = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10')])
    const id = await idOf(t, '2026-12-10')
    await repo.dismiss(id)
    await repo.watch(id, '2026-12-20')
    await repo.acknowledge(id)
    for (const what of ['announced', 'goneTold', 'asked'] as const) await repo.mark(id, what)
    await age(id)
    const before = (await repo.get(id))!
    expect(near(before.lastSeenAt)).toBe(false)
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10', { numerator: 5, denominator: 1, ratioText: '5 : 1' })])
    const after = (await repo.get(id))!
    expect(after).toEqual({ ...before, numerator: 5, denominator: 1, ratioText: '5 : 1', lastSeenAt: after.lastSeenAt })
    expect(near(after.lastSeenAt)).toBe(true)
    expect(after.firstSeenAt).toBe(before.firstSeenAt)
    expect(after.dismissedAt).not.toBeNull()
    expect(after.askAfter).toBe('2026-12-20')
  })

  test('a stored row dated on or after from that an answer lacks is missed once, twice, and 0 again when an answer has it', async () => {
    const { repo, ticker } = env()
    const [a, b] = [ticker(), ticker()]
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(a, '2026-12-10'), calendarSplit(b, '2026-12-11')])
    const missed = async () => [(await repo.listForTicker(a))[0]!.missed, (await repo.listForTicker(b))[0]!.missed]
    const only = [calendarSplit(b, '2026-12-11')]
    await repo.applyAnswer('nasdaq', '2026-12-01', only)
    expect(await missed()).toEqual([1, 0])
    await repo.applyAnswer('nasdaq', '2026-12-01', only)
    expect(await missed()).toEqual([2, 0])
    await repo.applyAnswer('nasdaq', '2026-12-01', only)
    expect(await missed()).toEqual([3, 0])
    const [row] = await repo.listForTicker(a)
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(a, '2026-12-10'), ...only])
    expect(await missed()).toEqual([0, 0])
    // nothing else of a row that reappears changes
    expect(await repo.listForTicker(a)).toEqual([{ ...row!, missed: 0, lastSeenAt: expect.any(Number) }])
  })

  test('an entry that comes back from gone loses the marks that it was announced, told gone and asked; one that missed once keeps its marks', async () => {
    const { repo, ticker } = env()
    const [gone, once, only] = [ticker(), ticker(), ticker()]
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(gone, '2026-12-10'), calendarSplit(once, '2026-12-11'), calendarSplit(only, '2026-12-12')])
    for (const t of [gone, once]) for (const what of ['announced', 'asked'] as const) await repo.mark(await idOf(t, t === gone ? '2026-12-10' : '2026-12-11'), what)
    await repo.mark(await idOf(gone, '2026-12-10'), 'goneTold')
    await repo.mark(await idOf(once, '2026-12-11'), 'goneTold')
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(only, '2026-12-12')]) // gone and once miss once
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(only, '2026-12-12'), calendarSplit(once, '2026-12-11')]) // gone misses twice, once is back
    const [goneRow] = await repo.listForTicker(gone)
    expect(goneRow).toMatchObject({ missed: 2, announcedAt: expect.any(Number), goneToldAt: expect.any(Number) })
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(gone, '2026-12-10'), calendarSplit(once, '2026-12-11'), calendarSplit(only, '2026-12-12')])
    expect((await repo.listForTicker(gone))[0]).toMatchObject({ missed: 0, announcedAt: null, goneToldAt: null, askedAt: null })
    expect((await repo.listForTicker(once))[0]).toMatchObject({ missed: 0, announcedAt: expect.any(Number), goneToldAt: expect.any(Number) })
  })

  test('a row that is back from gone and one that is new are written in one answer', async () => {
    const { repo, ticker } = env()
    const [back, fresh] = [ticker(), ticker()]
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(back, '2026-12-10'), calendarSplit(fresh, '2026-12-20')])
    await repo.mark(await idOf(back, '2026-12-10'), 'announced')
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(fresh, '2026-12-20')])
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(fresh, '2026-12-20')])
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(back, '2026-12-10'), calendarSplit(fresh, '2026-12-20'), calendarSplit(ticker(), '2026-12-21')])
    expect((await repo.listForTicker(back))[0]).toMatchObject({ missed: 0, announcedAt: null })
    expect((await repo.listForTicker(fresh))[0]).toMatchObject({ missed: 0 })
  })

  test('listedKeys answers the rows dated on or after the day that the last answers listed (missed 0), and no other', async () => {
    const { repo, ticker } = env()
    const [past, listedNow, missed] = [ticker(), ticker(), ticker()]
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(past, '2026-12-05'), calendarSplit(listedNow, '2026-12-10'), calendarSplit(missed, '2026-12-11')])
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(past, '2026-12-05'), calendarSplit(listedNow, '2026-12-10')])
    const keys = (await repo.listedKeys('nasdaq', '2026-12-08')).filter((k) => [past, listedNow, missed].includes(k.ticker))
    expect(keys).toEqual([{ ticker: listedNow, effectiveOn: '2026-12-10' }])
  })

  test('a lower-case symbol is stored upper-cased, updates the stored row of its ticker and is not also counted as missed', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10')])
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t.toLowerCase(), '2026-12-10', { numerator: 3, denominator: 1, ratioText: '3 : 1' })])
    expect(await repo.listForTicker(t)).toMatchObject([{ ticker: t, numerator: 3, denominator: 1, ratioText: '3 : 1', missed: 0 }])
    const fresh = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(fresh.toLowerCase(), '2026-12-11')])
    expect(await repo.listForTicker(fresh)).toMatchObject([{ ticker: fresh, missed: 0 }])
  })

  test('a stored row dated before from is untouched, and a row of the same ticker on another day counts on its own', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    const other = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-11-20'), calendarSplit(t, '2026-12-10'), calendarSplit(other, '2026-12-12')])
    await repo.applyAnswer('nasdaq', '2026-12-05', [calendarSplit(other, '2026-12-12')])
    expect((await repo.listForTicker(t)).map((r) => [r.effectiveOn, r.missed])).toEqual([['2026-11-20', 0], ['2026-12-10', 1]])
    expect((await repo.listForTicker(other)).map((r) => r.missed)).toEqual([0])
  })

  test('a row with no ratio is stored, and is updated to one when a later answer reads it', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10', { numerator: null, denominator: null, ratioText: 'odd' })])
    expect(await repo.listForTicker(t)).toMatchObject([{ numerator: null, denominator: null, ratioText: 'odd', missed: 0 }])
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10', { numerator: 1, denominator: 4, ratioText: '1 : 4' })])
    expect(await repo.listForTicker(t)).toMatchObject([{ numerator: 1, denominator: 4, ratioText: '1 : 4' }])
  })

  test('an empty answer changes nothing, not even a count', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10')])
    const before = await repo.listForTicker(t)
    await repo.applyAnswer('nasdaq', '2026-12-01', [])
    expect(await repo.listForTicker(t)).toEqual(before)
  })

  test('a large answer is stored whole', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    const days = Array.from({ length: 1200 }, (_, i) => addDays('2027-01-01', i))
    await repo.applyAnswer('nasdaq', '2026-12-01', days.map((d) => calendarSplit(t, d)))
    expect(await repo.listForTicker(t)).toHaveLength(1200)
    await repo.applyAnswer('nasdaq', '2026-12-01', days.slice(0, 1100).map((d) => calendarSplit(t, d)))
    expect((await repo.listForTicker(t)).filter((r) => r.missed === 1)).toHaveLength(100)
  })

  test('dismiss and restore, watch, acknowledge and each mark change their own column only', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10')])
    const id = await idOf(t, '2026-12-10')
    const get = async () => (await repo.get(id))!
    const base = await get()
    await repo.dismiss(id)
    expect(near((await get()).dismissedAt)).toBe(true)
    expect(await get()).toEqual({ ...base, dismissedAt: expect.any(Number) })
    await repo.restore(id)
    expect(await get()).toEqual(base)
    await repo.watch(id, '2026-12-20')
    expect(await get()).toEqual({ ...base, askAfter: '2026-12-20' })
    await repo.watch(id, '2026-12-22')
    expect((await get()).askAfter).toBe('2026-12-22')
    await repo.acknowledge(id)
    expect(near((await get()).acknowledgedAt)).toBe(true)
    await repo.mark(id, 'announced')
    expect(near((await get()).announcedAt)).toBe(true)
    expect((await get()).goneToldAt).toBeNull()
    await repo.mark(id, 'goneTold')
    expect(near((await get()).goneToldAt)).toBe(true)
    expect((await get()).askedAt).toBeNull()
    await repo.mark(id, 'asked')
    expect(near((await get()).askedAt)).toBe(true)
    expect((await get()).dismissedAt).toBeNull()
  })

  test('restore clears asked_at with dismissed_at', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10')])
    const id = await idOf(t, '2026-12-10')
    await repo.mark(id, 'announced')
    await repo.mark(id, 'asked')
    await repo.dismiss(id)
    expect((await repo.get(id))!).toMatchObject({ dismissedAt: expect.any(Number), askedAt: expect.any(Number) })
    await repo.restore(id)
    expect((await repo.get(id))!).toMatchObject({ dismissedAt: null, askedAt: null, announcedAt: expect.any(Number) })
  })

  test('watch sets ask_after and clears asked_at, and changes no other column', async () => {
    const { repo, ticker } = env()
    const t = ticker()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(t, '2026-12-10')])
    const id = await idOf(t, '2026-12-10')
    const get = async () => (await repo.get(id))!
    const base = await get()
    await repo.mark(id, 'announced')
    await repo.mark(id, 'asked')
    const told = await get()
    expect(told.askedAt).not.toBeNull()
    await repo.watch(id, '2026-12-20')
    expect(await get()).toEqual({ ...told, askAfter: '2026-12-20', askedAt: null })
    expect((await get()).announcedAt).toBe(told.announcedAt)
    await repo.mark(id, 'asked')
    await repo.watch(id, '2026-12-27')
    expect(await get()).toEqual({ ...told, askAfter: '2026-12-27', askedAt: null })
    expect(base.askedAt).toBeNull()
  })

  test('listForTickers filters by ticker and day, ascending by day then id; listForTicker is one ticker, ascending', async () => {
    const { repo, ticker } = env()
    const [a, b, c] = [ticker(), ticker(), ticker()]
    await repo.applyAnswer('nasdaq', '2026-11-01', [
      calendarSplit(a, '2026-12-14'), calendarSplit(b, '2026-12-10'), calendarSplit(a, '2026-11-20'), calendarSplit(c, '2026-12-11'), calendarSplit(a, '2026-12-10'),
    ])
    const days = (rows: { ticker: string; effectiveOn: string }[]) => rows.map((r) => [r.ticker, r.effectiveOn])
    expect(days(await repo.listForTicker(a))).toEqual([[a, '2026-11-20'], [a, '2026-12-10'], [a, '2026-12-14']])
    // b's row of the 10th was stored before a's, so it has the lower id
    expect(days(await repo.listForTickers([a, b], '2026-12-01'))).toEqual([[b, '2026-12-10'], [a, '2026-12-10'], [a, '2026-12-14']])
    expect(await repo.listForTickers([a], '2026-12-14')).toHaveLength(1)
    expect(await repo.listForTickers([], '2026-11-01')).toEqual([])
    expect(await repo.listForTicker(ticker())).toEqual([])
    const [first, second] = (await repo.listForTickers([a, b], '2026-12-10')).filter((r) => r.effectiveOn === '2026-12-10')
    expect(first!.id).toBeLessThan(second!.id)
  })

  test('isEmpty is false once a row is stored', async () => {
    const { repo, ticker } = env()
    await repo.applyAnswer('nasdaq', '2026-12-01', [calendarSplit(ticker(), '2026-12-10')])
    expect(await repo.isEmpty()).toBe(false)
  })
}
