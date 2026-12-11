import { describe, expect, test } from 'bun:test'
import { SPLIT_CALENDAR_READ_AT } from '../src/domain/split-calendar-read'
import { runIbStartupPass } from '../src/pipeline/ib-startup'
import { IB_TODAY, ibDaySetup, seedCloses, silence } from './ib-day-fixture'

const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
/** The given time New York on 2026-12-08 (winter: UTC-5). */
const at = (hhmm: string) => () => new Date(`${IB_TODAY}T${hhmm}:00-05:00`)

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

/** A calendar wired over an answer `fetch` gives; `settings` may be replaced by the test. */
function wireCalendar(s: Setup, fetch: () => Promise<never[]> = async () => []) {
  const asked: string[] = []
  s.deps.splitCalendar = {
    fetch: async (from) => { asked.push(from); return fetch() },
    repo: s.f.repos.splitCalendarRepo,
    settings: s.f.repos.settingsRepo,
    ownerTickers: async () => [],
  }
  return asked
}

/** A run whose last close is missing and cannot be fetched: an `early` pass skips it and leaves it active, a `retry` pass pauses it `split-suspected`. */
async function missingClose(time: string): Promise<Setup> {
  const s = await ibDaySetup({ now: at(time) }, { close: 'throw' })
  await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
  return s
}

describe('the start-up pass: the kind at the edges of its window', () => {
  test('04:30 exactly runs an early pass', async () => {
    const restore = silence()
    try {
      const s = await missingClose('04:30')
      expect(await runIbStartupPass(s.deps)).toEqual({ ...none, skipped: 1 })
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active', holdReason: null })
    } finally {
      restore()
    }
  })

  test('06:59 is early and 07:00 is retry', async () => {
    const restore = silence()
    try {
      const early = await missingClose('06:59')
      expect(await runIbStartupPass(early.deps)).toEqual({ ...none, skipped: 1 }) // a missing close does not count before 07:00
      expect(await early.f.repos.ibRunRepo.get(early.runId)).toMatchObject({ status: 'active', holdReason: null })

      const retry = await missingClose('07:00')
      expect(await runIbStartupPass(retry.deps)).toEqual({ ...none, paused: 1 }) // from 07:00 it does
      expect(await retry.f.repos.ibRunRepo.get(retry.runId)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    } finally {
      restore()
    }
  })

  test('14:59 is the last minute of a full day; 15:00 is outside', async () => {
    const s = await ibDaySetup({ now: at('14:59') })
    expect(await runIbStartupPass(s.deps)).toEqual({ ...none, sent: 1 })
    const over = await ibDaySetup({ now: at('15:00') })
    expect(await runIbStartupPass(over.deps)).toBe('outside')
    expect(over.fetched).toEqual([])
  })
})

describe('the start-up pass: a calendar read that fails does not stop the pass', () => {
  test('a read that answers failed (the list cannot be fetched): the pass still runs', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({ now: at('08:00') })
      const asked = wireCalendar(s, async () => { throw new Error('nasdaq down') })
      expect(await runIbStartupPass(s.deps)).toEqual({ ...none, sent: 1 })
      expect(asked).toHaveLength(1) // the read was tried
      expect(s.sent).toHaveLength(1)
      expect(await s.f.repos.settingsRepo.getAll()).not.toHaveProperty(SPLIT_CALENDAR_READ_AT) // no read time stored
    } finally {
      restore()
    }
  })

  test('a settings read that throws is logged and the pass still runs, with no calendar read', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({ now: at('08:00') })
      const asked = wireCalendar(s)
      s.deps.splitCalendar!.settings = { set: (k, v) => s.f.repos.settingsRepo.set(k, v), getAll: async () => { throw new Error('settings down') } }
      expect(await runIbStartupPass(s.deps)).toEqual({ ...none, sent: 1 })
      expect(asked).toEqual([])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })
})
