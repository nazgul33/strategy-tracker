import { describe, expect, test } from 'bun:test'
import { renderIbUnsentFinal } from '@st/telegram/ib'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, ibDaySetup, seedCloses, silence } from './ib-day-fixture'

const at = (hhmm: string) => () => new Date(`${IB_TODAY}T${hhmm}:00-05:00`)
const UNSENT = renderIbUnsentFinal({ name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, until: '15:00', close: '16:00' }, 'en')

describe('a run the final pass itself pauses', () => {
  test('gets the pause message and not the unsent message, though its day was held (#238.7)', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({ now: at('04:30') }, { close: 'throw' })
      await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.holds).toHaveLength(1)
      s.deps.now = at('15:00')
      expect(await runIbMorning(s.deps, { kind: 'final' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
      expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'paused' })
      expect(s.sent).toHaveLength(2)
      expect(s.sent).not.toContain(UNSENT)
    } finally {
      restore()
    }
  })
})

describe('a paused run whose orders went out before it was paused', () => {
  test('is served: a retry pass lists nothing and asks the provider nothing (#238.7)', async () => {
    const s = await ibDaySetup()
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], ['2026-12-07', 1_000_000n]])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    s.deps.now = at('07:00')
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', 'split-suspected')
    s.fetched.length = 0
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('idle')
    expect(s.fetched).toEqual([])
  })
})
