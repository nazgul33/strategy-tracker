import { describe, test, expect, spyOn } from 'bun:test'
import { runBootSweeps } from '../src/wire/boot-sweeps'
import { makeFakes } from './http-fakes'
import { makeRepos, now, noReviews } from './boot-sweeps-fixture'

// the zone the process started in — the DST test below must leave it exactly there, whatever it was
const offsetAtLoad = new Date('2026-07-01T12:00:00Z').getTimezoneOffset()

const DAY_MS = 86_400_000
const draftConfig = {
  ticker: 'A', fromDate: '2026-11-02', toDate: '2026-11-06', poolCents: 1_000_000, costPpm: 30,
  buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0, paramsJson: '{}',
}

// seeds one draft per age (ms before `at`) in the fake sim repo, runs the boot sweep, returns the ids and survivors
async function sweepDraftsAged(at: Date, agesMs: number[]) {
  const f = makeFakes()
  const ids: number[] = []
  for (const age of agesMs) {
    const id = await f.repos.simRepo.insertRun(draftConfig)
    f.simRuns.find((r) => r.id === id)!.createdAt = new Date(at.getTime() - age).toISOString()
    ids.push(id)
  }
  const log = spyOn(console, 'log').mockImplementation(() => {})
  try {
    await runBootSweeps({ simRepo: f.repos.simRepo, captureImageRepo: { sweepOrphans: async () => [] }, visionReviewRepo: noReviews, captureChoiceRepo: { deleteOlderThan: async () => [], requeueUnfinished: async () => [] }, ibDayLogRepo: { sweepPendingDelivery: async () => 0 } }, at)
  } finally {
    log.mockRestore()
  }
  return { ids, survivors: f.simRuns.map((r) => r.id) }
}

describe('runBootSweeps', () => {
  test('the draft window keeps 6 d and 7 d − 1 s, and sweeps 7 d + 1 s and 8 d', async () => {
    const { ids, survivors } = await sweepDraftsAged(new Date('2026-11-18T17:00:00Z'), [
      6 * DAY_MS, 7 * DAY_MS - 1000, 7 * DAY_MS + 1000, 8 * DAY_MS,
    ])
    expect(survivors).toEqual([ids[0]!, ids[1]!])
  })

  test('the window is 168 elapsed hours even across the fall-back change', async () => {
    // 2026-11-03 12:00 EST minus seven New York calendar days is 2026-10-27 12:00 EDT, 169 h back: a draft 168.5 h old
    // is past the real 168 h window (swept) but inside a calendar-day window (it would be kept)
    // the default runner zone is UTC, which has no fall-back change; calendar-day arithmetic only differs in a zone that does
    const prevTz = process.env.TZ
    process.env.TZ = 'America/New_York'
    try {
      const { ids, survivors } = await sweepDraftsAged(new Date('2026-11-03T17:00:00Z'), [168.5 * 3_600_000, 167.5 * 3_600_000])
      expect(survivors).toEqual([ids[1]!])
    } finally {
      // the runner defaults to UTC without setting TZ, so deleting the variable would fall back to the machine's zone
      process.env.TZ = prevTz ?? 'Etc/UTC'
    }
  })

  test('the DST test restores the zone the process started in', () => {
    expect(new Date('2026-07-01T12:00:00Z').getTimezoneOffset()).toBe(offsetAtLoad)
  })

  test('both sweeps run; the draft cutoff is exactly seven days before now', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { repos, draftArgs, orphanCalls } = makeRepos({ sweepDrafts: async () => 2 })
      await runBootSweeps(repos, now)
      expect(draftArgs).toEqual([new Date(now.getTime() - 7 * 86_400_000)])
      expect(orphanCalls()).toBe(1)
      expect(log).toHaveBeenCalledWith('[main] swept 2 stale sim draft(s) older than 7 days')
    } finally {
      log.mockRestore()
    }
  })
})
