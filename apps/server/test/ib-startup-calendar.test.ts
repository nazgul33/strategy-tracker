import { describe, expect, test } from 'bun:test'
import { SPLIT_CALENDAR_READ_AT } from '../src/domain/split-calendar-read'
import { runIbStartupPass } from '../src/pipeline/ib-startup'
import { IB_TODAY, ibDaySetup } from './ib-day-fixture'

/** The given time New York on a day (winter: UTC-5). */
const at = (hhmm: string, day = IB_TODAY) => () => new Date(`${day}T${hhmm}:00-05:00`)

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

function wireCalendar(s: Setup) {
  const asked: string[] = []
  s.deps.splitCalendar = {
    fetch: async (from) => { asked.push(from); return [] },
    repo: s.f.repos.splitCalendarRepo,
    settings: s.f.repos.settingsRepo,
    ownerTickers: async () => [],
  }
  return asked
}

describe('a start-up between the 04:15 calendar read and the 04:30 pass', () => {
  test('a stale calendar read is read once, the pass itself answers outside and nothing is planned', async () => {
    const s = await ibDaySetup({ now: at('04:20') })
    await s.f.repos.settingsRepo.set(SPLIT_CALENDAR_READ_AT, new Date('2026-12-07T20:15:00-05:00').toISOString())
    const asked = wireCalendar(s)
    expect(await runIbStartupPass(s.deps)).toBe('outside')
    expect(asked).toHaveLength(1)
    expect(await s.f.repos.settingsRepo.getAll()).toMatchObject({ [SPLIT_CALENDAR_READ_AT]: '2026-12-08T09:20:00.000Z' })
    expect(s.fetched).toEqual([])
    expect(s.sent).toEqual([])
    expect(s.f.ib.logs).toEqual([])
  })

  test('a fresh read, a start-up before 04:15, a closed day and an unwired calendar read nothing', async () => {
    const fresh = await ibDaySetup({ now: at('04:29') })
    await fresh.f.repos.settingsRepo.set(SPLIT_CALENDAR_READ_AT, new Date('2026-12-08T04:15:00-05:00').toISOString())
    const askedFresh = wireCalendar(fresh)
    expect(await runIbStartupPass(fresh.deps)).toBe('outside')
    expect(askedFresh).toEqual([])

    const early = await ibDaySetup({ now: at('04:14') })
    const askedEarly = wireCalendar(early)
    expect(await runIbStartupPass(early.deps)).toBe('outside')
    expect(askedEarly).toEqual([])

    const closed = await ibDaySetup({ today: () => '2026-11-26', now: at('04:20', '2026-11-26') })
    const askedClosed = wireCalendar(closed)
    expect(await runIbStartupPass(closed.deps)).toBe('outside')
    expect(askedClosed).toEqual([])

    const unwired = await ibDaySetup({ now: at('04:20') })
    expect(await runIbStartupPass(unwired.deps)).toBe('outside')
  })
})
