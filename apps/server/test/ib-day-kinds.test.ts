import { describe, expect, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { runIbSlot } from '../src/pipeline/ib-startup'
import { IB_TODAY, addIbRun, ibDaySetup, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'

const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
/** 10:00 New York on IB_TODAY (winter: UTC-5). */
const at = (hhmm: string, day = IB_TODAY) => () => new Date(`${day}T${hhmm}:00-05:00`)

describe('the kinds of a pass: retry and final serve only the runs not served', () => {
  test('a retry pass asks only for the tickers of runs not served', async () => {
    const restore = silence()
    try {
      const s = await waiting() // TQQQ waits for a split the calendar lists
      await addIbRun(s.f, 'SOXL', 'Sx')
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, sent: 1, skipped: 1 })
      expect(s.fetched).toEqual(['TQQQ', 'SOXL', 'TQQQ', 'SOXL']) // the jump look, then the split check
      s.fetched.length = 0
      s.preCalls.length = 0
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, waiting: 1 })
      expect(s.fetched).toEqual(['TQQQ']) // both prices are stored, so the look asks nothing
      expect(s.preCalls.map(([ticker]) => ticker)).not.toContain('SOXL')
    } finally {
      restore()
    }
  })

  test('runIbSlot: over after the cutoff, closed on a closed day', async () => {
    const s = await ibDaySetup({ now: at('15:30') })
    expect(await runIbSlot(s.deps)).toBe('over')
    expect(s.fetched).toEqual([])
    expect(s.sent).toEqual([])
    expect(s.f.ib.logs).toEqual([])
    const closed = await ibDaySetup({ today: () => '2026-11-26', now: at('10:00', '2026-11-26') })
    expect(await runIbSlot(closed.deps)).toBe('closed')
    expect(closed.fetched).toEqual([])
  })

  test('runIbSlot: a slot before the cutoff runs the pass of its kind', async () => {
    const s = await ibDaySetup({ now: at('10:00') })
    expect(await runIbSlot(s.deps)).toEqual({ ...none, sent: 1 })
    expect(await runIbSlot({ ...s.deps, now: at('15:07') })).toBe('idle')
  })

  test('a run resumed at 11:10 is sent by the 11:30 retry pass', async () => {
    const s = await ibDaySetup({ now: at('04:30') })
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, paused: 1 })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['paused'])
    s.deps.now = at('07:00')
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('idle') // its paused row serves it while it stays paused
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'active', null)
    s.deps.now = at('11:30')
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, sent: 1 })
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['paused', IB_TODAY], ['morning', IB_TODAY]])
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain('Buy ')
  })
})
