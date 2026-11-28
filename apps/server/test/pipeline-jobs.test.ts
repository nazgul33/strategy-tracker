import { describe, test, expect } from 'bun:test'
import { startJobs } from '../src/pipeline/wire'
import { setup } from './vr-day-fixture'

const EVENING = '0 17-19 * * 1-5'
const IB_FIRST = '30 4 * * 1-5'
const IB_RETRIES = '0 5,6 * * 1-5'
const IB_LAST = '0 7 * * 1-5'

describe('startJobs', () => {
  test('registers the morning, reminder, December, evening and the three IB jobs', async () => {
    const { deps } = await setup({ today: () => '2026-11-26' }, { vr: null })
    const logs: string[] = []
    const jobs = startJobs(deps, (m) => logs.push(m))
    try {
      const patterns = jobs.map((j) => j.getPattern())
      for (const p of ['30 7 * * 1-5', '5 16 * * 1-5', '0 8 1 12 *', EVENING, IB_FIRST, IB_RETRIES, IB_LAST]) expect(patterns).toContain(p)
      expect(jobs).toHaveLength(7)
      for (const j of jobs) expect(j.options.timezone).toBe('America/New_York')

      const ib = (p: string) => jobs.find((j) => j.getPattern() === p)!
      expect(ib(IB_FIRST).nextRun(new Date('2026-12-08T09:29:00Z'))?.toISOString()).toBe('2026-12-08T09:30:00.000Z')
      expect(ib(IB_RETRIES).nextRun(new Date('2026-12-08T09:30:00Z'))?.toISOString()).toBe('2026-12-08T10:00:00.000Z')
      expect(ib(IB_RETRIES).nextRun(new Date('2026-12-08T10:00:00Z'))?.toISOString()).toBe('2026-12-08T11:00:00.000Z')
      expect(ib(IB_LAST).nextRun(new Date('2026-12-08T11:00:00Z'))?.toISOString()).toBe('2026-12-08T12:00:00.000Z')
      expect(ib(IB_FIRST).nextRun(new Date('2026-12-04T12:00:00Z'))?.toISOString()).toBe('2026-12-07T09:30:00.000Z')
      for (const p of [IB_FIRST, IB_RETRIES, IB_LAST]) {
        await ib(p).trigger()
        expect(logs.filter((l) => l === 'ib morning: closed')).toHaveLength(1)
        logs.length = 0
      }

      const evening = jobs.find((j) => j.getPattern() === EVENING)!
      const next = (at: string) => evening.nextRun(new Date(at))?.toISOString()
      expect(next('2026-11-24T21:00:00Z')).toBe('2026-11-24T22:00:00.000Z')
      expect(next('2026-11-24T22:00:00Z')).toBe('2026-11-24T23:00:00.000Z')
      expect(next('2026-11-24T23:00:00Z')).toBe('2026-11-25T00:00:00.000Z')
      expect(next('2026-11-25T00:00:00Z')).toBe('2026-11-25T22:00:00.000Z')
      expect(next('2026-03-06T23:00:00Z')).toBe('2026-03-07T00:00:00.000Z')
      expect(next('2026-03-07T00:00:00Z')).toBe('2026-03-09T21:00:00.000Z')

      await evening.trigger()
      expect(logs).toContain('evening closes: closed')
    } finally {
      for (const j of jobs) j.stop()
    }
  })
})
