import { describe, expect, spyOn, test } from 'bun:test'
import { openedParts } from '../src/domain/ib/read-open'
import { A_START } from './ib-assumed-fixture'
import { confirmSetup, WED } from './ib-pending-confirm-fixture'

/** Cycle 1 sold out on 12-02: the next cycle opens on the morning of 12-03, and no read has opened it. */
async function unopenedEnd() {
  const t = await confirmSetup()
  await t.fill('buy', 10, 300_000n, A_START)
  await t.fill('sell', 10, 320_000n, '2026-12-02')
  expect(t.f.ib.cycles).toHaveLength(1)
  return t
}

describe('openedParts', () => {
  test('opens the next cycle under the lock and answers its parts', async () => {
    const t = await unopenedEnd()
    const parts = await openedParts(t.run, t.f.repos, WED)
    expect(parts.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, A_START], [2, '2026-12-03']])
    expect(parts.assumeBefore).toBe(WED)
    expect(t.f.ib.cycles).toHaveLength(2)
  })

  test('a failing ibCycleRepo.open: the read answers the unopened parts and logs; the next read opens the cycle', async () => {
    const t = await unopenedEnd()
    const open = t.f.repos.ibCycleRepo.open
    t.f.repos.ibCycleRepo.open = async () => { throw new Error('db down') }
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const parts = await openedParts(t.run, t.f.repos, WED)
      expect(parts.cycles.map((c) => c.seq)).toEqual([1])
      expect(parts.assumeBefore).toBe(WED)
      expect(t.f.ib.cycles).toHaveLength(1)
      expect(log).toHaveBeenCalledTimes(1)
      expect(log.mock.calls[0]!.slice(0, 2)).toEqual(['ib read could not open the next cycle:', { runId: t.runId }])
    } finally {
      log.mockRestore()
      t.f.repos.ibCycleRepo.open = open
    }
    const next = await openedParts(t.run, t.f.repos, WED)
    expect(next.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(t.f.ib.cycles).toHaveLength(2)
  })

  test('reads the run again under the lock: a pool changed after the caller read it freezes the next cycle', async () => {
    const t = await unopenedEnd()
    const stale = { ...t.run }
    ;t.f.ib.runs.find((r) => r.id === t.runId)!.poolCents = 500_000
    expect(stale.poolCents).toBe(1_000_000)
    const parts = await openedParts(stale, t.f.repos, WED)
    expect(parts.cycles.at(-1)).toMatchObject({ seq: 2, poolCents: 500_000 })
  })
})
