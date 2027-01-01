import { describe, test, expect, spyOn } from 'bun:test'
import { runBootSweeps } from '../src/wire/boot-sweeps'
import { makeRepos, now } from './boot-sweeps-fixture'

describe('runBootSweeps', () => {
  test('a failing step is logged, not thrown, and the other steps still run', async () => {
    const boom = async (): Promise<never> => { throw new Error('db down') }
    const expired = [{ chatId: 'a', unanswered: 2 }]
    const counts = [{ chatId: 'a', count: 2 }]
    const steps = [
      ['sweepDrafts', 'sim draft sweep failed (continuing):'],
      ['sweepOrphans', 'screenshot sweep failed (continuing):'],
      ['deleteOlderThan', 'expired question sweep failed (continuing):'],
      ['sweepPendingDelivery', 'IB delivery sweep failed (continuing):'],
      ['requeueUnfinished', 'screenshot re-queue failed (continuing):'],
      ['unplanned', 'IB day plan backfill failed (continuing):'],
    ] as const
    for (const [step, line] of steps) {
      const err = spyOn(console, 'error').mockImplementation(() => {})
      const log = spyOn(console, 'log').mockImplementation(() => {})
      try {
        let delivery = 0
        const { repos, calls, choiceCutoffs } = makeRepos({
          deleteOlderThan: async () => expired, requeueUnfinished: async () => counts, sweepPendingDelivery: async () => { delivery++; return 0 },
          [step]: step === 'sweepPendingDelivery' ? async () => { delivery++; return boom() } : boom,
        })
        const swept = await runBootSweeps(repos, now)
        expect([step, swept]).toEqual([step, { expiredChoices: step === 'deleteOlderThan' ? [] : expired, requeued: step === 'requeueUnfinished' ? [] : counts }])
        expect([step, calls, choiceCutoffs.length, delivery]).toEqual([step, ['sweepDrafts', 'sweepOrphans', 'requeueUnfinished'], 1, 1])
        expect(err).toHaveBeenCalledTimes(1)
        expect(String(err.mock.calls[0]![0])).toContain(line)
      } finally {
        err.mockRestore()
        log.mockRestore()
      }
    }
  })

  test('the swept capture ids and the undelivered IB orders messages are logged', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos } = makeRepos({ sweepOrphans: async () => [3, 9], sweepPendingDelivery: async () => 2 })
      await runBootSweeps(repos, now)
      expect(log.mock.calls.map((c) => String(c[0])).some((l) => l.includes('3, 9'))).toBe(true)
      expect(log).toHaveBeenCalledWith('[main] marked 2 unfinished IB orders message(s) undelivered')
    } finally {
      log.mockRestore()
    }
  })

  test('the day is the New York one: shortly after midnight UTC it is still the day before', async () => {
    const { repos, orphanDays } = makeRepos()
    await runBootSweeps(repos, new Date('2026-11-21T03:00:00Z'))
    expect(orphanDays).toEqual(['2026-11-20'])
  })

  test('screenshots older than 24 hours are deleted and the unanswered count is logged', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos, choiceCutoffs } = makeRepos({ deleteOlderThan: async () => [{ chatId: 'a', unanswered: 2 }, { chatId: 'b', unanswered: 1 }] })
      await runBootSweeps(repos, now)
      expect(choiceCutoffs).toEqual([new Date(now.getTime() - 86_400_000)])
      expect(log).toHaveBeenCalledWith('[main] deleted 3 unanswered expired screenshot(s)')
    } finally {
      log.mockRestore()
    }
  })

  test('nothing is logged about screenshots or the delivery when there was nothing', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await runBootSweeps(makeRepos().repos, now)
      const lines = log.mock.calls.map((c) => String(c[0]))
      expect(lines.some((l) => l.includes('screenshot') || l.includes('undelivered'))).toBe(false)
    } finally {
      log.mockRestore()
    }
  })

  test('an unfinished claimed row is re-queued and counted per chat', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const counts = [{ chatId: 'a', count: 2 }, { chatId: 'b', count: 1 }]
      const { repos, calls } = makeRepos({ requeueUnfinished: async () => counts })
      const swept = await runBootSweeps(repos, now)
      expect(swept.requeued).toEqual(counts)
      expect(calls.at(-1)).toBe('requeueUnfinished')
      expect(log).toHaveBeenCalledWith('[main] re-queued 3 unfinished screenshot(s)')
    } finally {
      log.mockRestore()
    }
  })
})
