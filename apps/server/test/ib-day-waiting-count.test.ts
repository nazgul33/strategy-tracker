import { describe, expect, test } from 'bun:test'
import { ibMorningLine } from '../src/pipeline/ib-startup'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'

const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

describe('the morning pass counts', () => {
  test('a retry pass counts a run still waiting on its skipped day as waiting, not failed', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      for (const kind of ['early', 'retry', 'final'] as const) expect(await runIbMorning(s.deps, { kind })).toEqual({ ...none, waiting: 1 })
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
    } finally {
      restore()
    }
  })

  test('a run whose plan throws still counts failed', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      const list = s.f.repos.ibFillRepo.listForRun.bind(s.f.repos.ibFillRepo)
      s.f.repos.ibFillRepo.listForRun = async () => { throw new Error('db down') }
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, failed: 1 })
      s.f.repos.ibFillRepo.listForRun = list
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, waiting: 1 })
    } finally {
      restore()
    }
  })

  test('the log line names the waiting count', () => {
    expect(ibMorningLine({ sent: 1, paused: 2, skipped: 3, waiting: 4, failed: 5 })).toBe('1 sent, 2 paused, 3 skipped, 4 waiting, 5 failed')
  })
})
