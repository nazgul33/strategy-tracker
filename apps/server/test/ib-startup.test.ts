import { describe, expect, test } from 'bun:test'
import { renderIbUnsentFinal } from '@st/telegram/ib'
import { SPLIT_CALENDAR_READ_AT } from '../src/domain/split-calendar-read'
import { ibMorningBusy, runIbMorning } from '../src/pipeline/ib-day'
import { calendarBehind, runIbStartupPass } from '../src/pipeline/ib-startup'
import type { DayDeps } from '../src/pipeline/day'
import { IB_TODAY, ibDaySetup, seedCloses, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'

const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
/** The given time New York on a day (winter: UTC-5). */
const at = (hhmm: string, day = IB_TODAY) => () => new Date(`${day}T${hhmm}:00-05:00`)

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

/** Wires a calendar read over an empty answer; `onFetch` runs when the read asks the list, and may hold it. */
function wireCalendar(s: Setup, onFetch: () => Promise<void> | void = () => {}) {
  const asked: string[] = []
  s.deps.splitCalendar = {
    fetch: async (from) => { asked.push(from); await onFetch(); return [] },
    repo: s.f.repos.splitCalendarRepo,
    settings: s.f.repos.settingsRepo,
    ownerTickers: async () => [],
  }
  return asked
}

describe('the start-up pass: its window', () => {
  test('nothing before 04:30, at 15:00 or later, on a closed day, or while a pass runs', async () => {
    const s = await ibDaySetup({ now: at('04:29') })
    expect(await runIbStartupPass(s.deps)).toBe('outside')
    s.deps.now = at('15:00')
    expect(await runIbStartupPass(s.deps)).toBe('outside')
    s.deps.now = at('16:30')
    expect(await runIbStartupPass(s.deps)).toBe('outside')
    const closed = await ibDaySetup({ today: () => '2026-11-26', now: at('10:00', '2026-11-26') })
    expect(await runIbStartupPass(closed.deps)).toBe('outside')
    expect(s.fetched).toEqual([])
    expect(s.preCalls).toEqual([])
    expect(closed.fetched).toEqual([])
    expect(s.sent).toEqual([])

    s.deps.now = at('10:00')
    const running = runIbMorning(s.deps, { kind: 'retry' })
    expect(await runIbStartupPass(s.deps)).toBe('busy')
    expect(await running).toEqual({ ...none, sent: 1 })
    expect(s.sent).toHaveLength(1)
  })

  test('an early pass at 06:10 and a retry pass at 08:00', async () => {
    const restore = silence()
    try {
      const early = await ibDaySetup({ now: at('06:10') }, { close: 'throw' })
      await seedCloses(early.f, 'TQQQ', [['2026-12-03', 100_000n]])
      expect(await runIbStartupPass(early.deps)).toEqual({ ...none, skipped: 1 }) // a missing close does not count before 07:00
      expect(await early.f.repos.ibRunRepo.get(early.runId)).toMatchObject({ status: 'active', holdReason: null })

      const late = await ibDaySetup({ now: at('08:00') })
      expect(await runIbStartupPass(late.deps)).toEqual({ ...none, sent: 1 })
      expect(await runIbStartupPass(late.deps)).toBe('idle') // served
      expect(late.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a start-up pass logs its line and never rejects', async () => {
    const s = await ibDaySetup({ now: at('08:00') })
    const lines: string[] = []
    expect(await runIbStartupPass(s.deps, (m) => lines.push(m))).toEqual({ ...none, sent: 1 })
    expect(await runIbStartupPass(s.deps, (m) => lines.push(m))).toBe('idle')
    expect(await runIbStartupPass({ ...s.deps, now: at('04:00') }, (m) => lines.push(m))).toBe('outside')
    expect(lines).toEqual(['ib morning (start-up): 1 sent, 0 paused, 0 skipped, 0 waiting, 0 failed', 'ib morning (start-up): idle'])

    const restore = silence()
    try {
      const broken: DayDeps = { ...s.deps, today: () => { throw new Error('clock down') } }
      expect(await runIbStartupPass(broken, (m) => lines.push(m))).toEqual({ ...none, failed: 1 })
      expect(lines.at(-1)).toBe('ib morning (start-up) error: Error: clock down')
    } finally {
      restore()
    }
  })

  test('the start-up pass never runs as the final one: it runs up to the cutoff and sends no final message', async () => {
    const restore = silence()
    try {
      const unsent = renderIbUnsentFinal({ name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, until: '15:00', close: '16:00' }, 'en')
      const s = await waiting({}, { now: at('14:59') }) // the calendar lists a split nothing has answered: the run is skipped and held
      expect(await runIbStartupPass(s.deps)).toEqual({ ...none, skipped: 1 })
      expect(s.f.ib.holds).toHaveLength(1)
      const before = s.sent.length
      expect(before).toBe(1)
      expect(s.sent).not.toContain(unsent)
      s.deps.now = at('15:00')
      expect(await runIbStartupPass(s.deps)).toBe('outside')
      expect(s.sent).toHaveLength(before)

      // a 13:00-close day: the cutoff is 12:00
      const early = await ibDaySetup({ today: () => '2026-12-24', now: at('11:59', '2026-12-24') })
      expect(await runIbStartupPass(early.deps)).not.toBe('outside')
      early.deps.now = at('12:00', '2026-12-24')
      expect(await runIbStartupPass(early.deps)).toBe('outside')
    } finally {
      restore()
    }
  })
})

describe('the start-up pass: the calendar read first', () => {
  test('a stale calendar read runs first; a fresh one does not', async () => {
    const stale = await ibDaySetup({ now: at('08:00') })
    await stale.f.repos.settingsRepo.set(SPLIT_CALENDAR_READ_AT, new Date('2026-12-07T20:15:00-05:00').toISOString())
    const seen: string[][] = []
    const askedStale = wireCalendar(stale, () => { seen.push([...stale.fetched]) })
    expect(await runIbStartupPass(stale.deps)).toEqual({ ...none, sent: 1 })
    expect(askedStale).toHaveLength(1)
    expect(seen).toEqual([[]]) // the read asked before the pass asked the provider anything
    expect(stale.fetched).toEqual(['TQQQ'])
    expect(await stale.f.repos.settingsRepo.getAll()).toMatchObject({ [SPLIT_CALENDAR_READ_AT]: '2026-12-08T13:00:00.000Z' })

    const fresh = await ibDaySetup({ now: at('08:00') })
    await fresh.f.repos.settingsRepo.set(SPLIT_CALENDAR_READ_AT, new Date('2026-12-08T04:15:00-05:00').toISOString())
    const askedFresh = wireCalendar(fresh)
    expect(await runIbStartupPass(fresh.deps)).toEqual({ ...none, sent: 1 })
    expect(askedFresh).toEqual([])

    const unwired = await ibDaySetup({ now: at('08:00') })
    expect(await runIbStartupPass(unwired.deps)).toEqual({ ...none, sent: 1 }) // no calendar wired: nothing to read
  })

  test('a calendar read that is not asked while a pass runs: busy answers before the read', async () => {
    const s = await ibDaySetup({ now: at('08:00') })
    const asked = wireCalendar(s)
    const running = runIbMorning(s.deps, { kind: 'retry' })
    expect(await runIbStartupPass(s.deps)).toBe('busy')
    await running
    expect(asked).toEqual([])
  })

  test('the start-up pass and a cron pass started together write one skip, one hold and one message', async () => {
    const restore = silence()
    try {
      const s = await waiting({}, { now: at('08:00') }) // the calendar lists a split nothing has answered
      s.f.cal.rows[0]!.announcedAt = Date.now() // the read has told the owner of the entry already: its message is not counted below
      let release = () => {}
      const gate = new Promise<void>((r) => { release = r })
      let entered = () => {}
      const reading = new Promise<void>((r) => { entered = r })
      wireCalendar(s, async () => { entered(); await gate })
      const startup = runIbStartupPass(s.deps) // a stale read: it awaits the calendar before it registers its pass
      await reading
      expect(ibMorningBusy()).toBe(false) // the start-up pass has not registered yet: it awaits the read
      const cron = runIbMorning(s.deps, { kind: 'retry' }) // the cron fires meanwhile
      expect(ibMorningBusy()).toBe(true) // the cron's pass runs while the start-up awaits its read: the two overlap
      release()
      const [up, cr] = await Promise.all([startup, cron])
      expect(typeof up === 'string' ? up : up.skipped + up.waiting + up.failed).toBe(1)
      expect(typeof cr === 'string' ? cr : cr.skipped + cr.waiting + cr.failed).toBe(1)
      const counts = [up, cr].map((r) => (typeof r === 'string' ? none : r))
      expect(counts.reduce((n, c) => n + c.skipped, 0)).toBe(1) // exactly one pass wrote the skip
      expect(counts.reduce((n, c) => n + c.waiting, 0)).toBe(1) // the other found the row and counted the run waiting
      expect(ibMorningBusy()).toBe(false)
      expect(s.f.ib.logs.filter((l) => l.kind === 'skipped')).toHaveLength(1)
      expect(s.f.ib.holds).toHaveLength(1)
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('no orders were sent yet')
    } finally {
      restore()
    }
  })
})

describe('calendarBehind', () => {
  const T = IB_TODAY
  test('a missing value, or one that is not a time, is behind', () => {
    expect(calendarBehind(undefined, T, '08:00')).toBe(true)
    expect(calendarBehind('', T, '08:00')).toBe(true)
    expect(calendarBehind('soon', T, '08:00')).toBe(true)
  })

  test('before 12:15 the 04:15 slot of today is the latest; from 12:15 the 12:15 slot', () => {
    const iso = (local: string) => new Date(`${local}-05:00`).toISOString()
    expect(calendarBehind(iso('2026-12-07T20:15:00'), T, '04:30')).toBe(true)
    expect(calendarBehind(iso('2026-12-08T04:14:00'), T, '04:30')).toBe(true)
    expect(calendarBehind(iso('2026-12-08T04:15:00'), T, '04:30')).toBe(false)
    expect(calendarBehind(iso('2026-12-08T04:15:00'), T, '12:14')).toBe(false)
    expect(calendarBehind(iso('2026-12-08T04:15:00'), T, '12:15')).toBe(true)
    expect(calendarBehind(iso('2026-12-08T12:15:30'), T, '14:00')).toBe(false)
    expect(calendarBehind(iso('2026-12-08T13:00:00'), T, '12:30')).toBe(false)
  })

  test('the read time is compared as New York date and time, not as UTC', () => {
    // 2026-12-09T01:30Z is 20:30 on the 8th in New York
    expect(calendarBehind('2026-12-09T01:30:00.000Z', T, '14:00')).toBe(false)
    // 2026-12-08T09:00Z is 04:00 on the 8th in New York: before the 04:15 slot
    expect(calendarBehind('2026-12-08T09:00:00.000Z', T, '08:00')).toBe(true)
  })
})
