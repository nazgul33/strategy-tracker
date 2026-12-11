import { describe, test, expect, spyOn } from 'bun:test'
import { runBootSweeps } from '../src/wire/boot-sweeps'
import { makeRepos, now, unfrozen } from './boot-sweeps-fixture'

describe('runBootSweeps', () => {
  test('a failing draft sweep still runs the screenshot sweep, and neither throws', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos, orphanCalls } = makeRepos({ sweepDrafts: async () => { throw new Error('lock timeout') } })
      await expect(runBootSweeps(repos, now)).resolves.toEqual({ expiredChoices: [] })
      expect(err).toHaveBeenCalledTimes(1)
      expect(orphanCalls()).toBe(1)
    } finally {
      err.mockRestore()
      log.mockRestore()
    }
  })

  test('a failing screenshot sweep is logged, not thrown', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos } = makeRepos({ sweepOrphans: async () => { throw new Error('db down') } })
      await expect(runBootSweeps(repos, now)).resolves.toEqual({ expiredChoices: [] })
      expect(err).toHaveBeenCalledTimes(1)
    } finally {
      err.mockRestore()
      log.mockRestore()
    }
  })

  test('swept capture ids are logged', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos } = makeRepos({ sweepOrphans: async () => [3, 9] })
      await runBootSweeps(repos, now)
      const lines = log.mock.calls.map((c) => String(c[0]))
      expect(lines.some((l) => l.includes('3, 9'))).toBe(true)
    } finally {
      log.mockRestore()
    }
  })

  test('nothing is logged about screenshots when none were swept', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos } = makeRepos()
      await runBootSweeps(repos, now)
      expect(log.mock.calls.map((c) => String(c[0])).some((l) => l.includes('screenshots'))).toBe(false)
    } finally {
      log.mockRestore()
    }
  })

  test('the review rebuild runs after both sweeps and logs the ids it rebuilt', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos, inserted, orphanCalls, calls } = makeRepos({ listUnfrozenKept: async () => [unfrozen(5), unfrozen(8)] })
      await runBootSweeps(repos, now)
      expect(calls).toEqual(['sweepDrafts', 'sweepOrphans', 'listUnfrozenKept'])
      expect(orphanCalls()).toBe(1)
      expect(inserted).toEqual([5, 8])
      expect(log).toHaveBeenCalledWith('[main] rebuilt review records for pending fill ids: 5, 8')
    } finally {
      log.mockRestore()
    }
  })

  test('nothing is logged about the rebuild when no record was missing', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos } = makeRepos()
      await runBootSweeps(repos, now)
      expect(log.mock.calls.map((c) => String(c[0])).some((l) => l.includes('rebuilt'))).toBe(false)
    } finally {
      log.mockRestore()
    }
  })

  test('a failing review rebuild is logged, not thrown, and the sweeps still ran', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos, orphanCalls } = makeRepos({ listUnfrozenKept: async () => { throw new Error('db down') } })
      await expect(runBootSweeps(repos, now)).resolves.toEqual({ expiredChoices: [] })
      expect(err).toHaveBeenCalledTimes(1)
      expect(String(err.mock.calls[0]![0])).toContain('review record rebuild failed (continuing):')
      expect(orphanCalls()).toBe(1)
    } finally {
      err.mockRestore()
      log.mockRestore()
    }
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

  test('the boot sweep returns the expired counts; a failing sweep returns none and the boot continues', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const counts = [{ chatId: 'a', unanswered: 2 }, { chatId: 'b', unanswered: 1 }]
      expect(await runBootSweeps(makeRepos({ deleteOlderThan: async () => counts }).repos, now)).toEqual({ expiredChoices: counts })
      expect(await runBootSweeps(makeRepos().repos, now)).toEqual({ expiredChoices: [] })
      const failing = makeRepos({ deleteOlderThan: async () => { throw new Error('db down') } })
      expect(await runBootSweeps(failing.repos, now)).toEqual({ expiredChoices: [] })
      expect(failing.calls).toEqual(['sweepDrafts', 'sweepOrphans', 'listUnfrozenKept'])
    } finally {
      err.mockRestore()
      log.mockRestore()
    }
  })

  test('nothing is logged about screenshots when none was unanswered', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos } = makeRepos()
      await runBootSweeps(repos, now)
      expect(log.mock.calls.map((c) => String(c[0])).some((l) => l.includes('screenshot'))).toBe(false)
    } finally {
      log.mockRestore()
    }
  })

  test('a failing question sweep is logged, not thrown, and the other steps still ran', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos, calls } = makeRepos({ deleteOlderThan: async () => { throw new Error('db down') } })
      await expect(runBootSweeps(repos, now)).resolves.toEqual({ expiredChoices: [] })
      expect(err).toHaveBeenCalledTimes(1)
      expect(String(err.mock.calls[0]![0])).toContain('expired question sweep failed (continuing):')
      expect(calls).toEqual(['sweepDrafts', 'sweepOrphans', 'listUnfrozenKept'])
    } finally {
      err.mockRestore()
      log.mockRestore()
    }
  })

  test('the fifth step marks pending rows undelivered and logs the count', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos } = makeRepos({ sweepPendingDelivery: async () => 2 })
      await runBootSweeps(repos, now)
      expect(log).toHaveBeenCalledWith('[main] marked 2 unfinished IB orders message(s) undelivered')
    } finally {
      log.mockRestore()
    }
  })

  test('nothing is logged about the delivery when no row was pending', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await runBootSweeps(makeRepos().repos, now)
      expect(log.mock.calls.map((c) => String(c[0])).some((l) => l.includes('undelivered'))).toBe(false)
    } finally {
      log.mockRestore()
    }
  })

  test('a failing delivery sweep is logged and the boot goes on', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const counts = [{ chatId: 'a', unanswered: 2 }]
      const { repos } = makeRepos({ sweepPendingDelivery: async () => { throw new Error('db down') }, deleteOlderThan: async () => counts })
      await expect(runBootSweeps(repos, now)).resolves.toEqual({ expiredChoices: counts })
      expect(err).toHaveBeenCalledTimes(1)
      expect(String(err.mock.calls[0]![0])).toContain('IB delivery sweep failed (continuing):')
    } finally {
      err.mockRestore()
      log.mockRestore()
    }
  })
})

