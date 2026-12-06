import { describe, it, expect } from 'bun:test'
import type { PendingSplitRow } from '../src/domain/repo-types'
import { AS_RECORDED, quietly, setup, SPLIT } from './split-recorder-fixture'

const NOW = Date.UTC(2026, 11, 16, 15, 0, 0)
const HOUR = 3_600_000
const THREE_FOR_ONE = { ...AS_RECORDED, numerator: 3 }

const row = (over: Partial<PendingSplitRow> = {}): PendingSplitRow => ({
  ticker: 'AAA', effectiveOn: SPLIT.date, numerator: 2, denominator: 1, quiet: false, firstSeenAtMs: NOW - 5 * HOUR, lastTriedAtMs: NOW - HOUR, ...over,
})

describe('makeSplitRecorder: pending rows against the provider\'s recorded splits', () => {
  it('a waiting row whose day has the provider\'s row of the same ratio is removed, not counted, and asks the provider nothing', async () => {
    const s = await setup({ now: NOW })
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [], null)
    s.f.pendingSplits.push(row({ lastTriedAtMs: NOW - 60_000 })) // written back by a failed call that lost the race to the record

    expect(await s.record('AAA', [])).toEqual({ recorded: 0, pending: 0 })

    expect(s.calls).toEqual([])
    expect(s.f.pendingSplits).toEqual([])
  })

  it('a due row whose day has the provider\'s row of another ratio is tried, warned about once an hour and counted pending, due or waiting', async () => {
    const s = await setup() // the real clock: the fake repository stamps its rows with it
    await s.f.repos.priceSplitRepo.record(THREE_FOR_ONE, [], null)
    s.f.pendingSplits.push(row({ lastTriedAtMs: Date.now() - 2 * HOUR }))

    const first = await quietly(() => s.record('AAA', []))

    expect(first.out).toEqual({ recorded: 0, pending: 1 })
    expect(first.warned).toHaveLength(1)
    expect(first.warned[0]).toContain('now reports the split of 2026-12-15 as 2-for-1; it is recorded as 3-for-1')
    expect(Date.now() - s.f.pendingSplits[0]!.lastTriedAtMs).toBeLessThan(HOUR)

    const second = await quietly(() => s.record('AAA', []))

    expect(second.out).toEqual({ recorded: 0, pending: 1 })
    expect(second.warned).toEqual([])
    expect(s.calls).toEqual([])
    expect(s.f.pendingSplits).toHaveLength(1)
  })

  it('a failed check of the stored splits stores the reported split as pending, as reported, and counts it', async () => {
    for (const quiet of [false, true]) {
      const s = await setup({ now: NOW })
      s.f.repos.priceSplitRepo.listForTicker = async () => { throw new Error('db down') }

      const failed = await quietly(() => s.record('AAA', [SPLIT], { quiet }))

      expect(failed.out).toEqual({ recorded: 0, pending: 1 })
      expect(failed.logged).toBe(1)
      expect(s.f.pendingSplits).toMatchObject([{ ticker: 'AAA', effectiveOn: SPLIT.date, numerator: 2, denominator: 1, quiet }])
      expect(s.calls).toEqual([])
    }
  })

  it('a failed check whose pending row cannot be stored is logged and the day still counts', async () => {
    const s = await setup({ now: NOW })
    s.f.repos.priceSplitRepo.listForTicker = async () => { throw new Error('db down') }
    s.f.repos.priceSplitPendingRepo.put = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 1 })
    expect(failed.logged).toBe(2)
  })
})
