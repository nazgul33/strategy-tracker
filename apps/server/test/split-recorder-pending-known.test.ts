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

  it('a due row whose day has the provider\'s row of another ratio is amended and removed, with no warning', async () => {
    const s = await setup() // the real clock: the fake repository stamps its rows with it
    await s.f.repos.priceSplitRepo.record(THREE_FOR_ONE, [], null)
    s.provider.splits = [SPLIT]
    s.f.pendingSplits.push(row({ lastTriedAtMs: Date.now() - 2 * HOUR }))

    const done = await quietly(() => s.record('AAA', []))

    expect(done.out).toEqual({ recorded: 1, pending: 0 })
    expect(done.warned).toEqual([])
    expect(done.logged).toBe(0)
    expect(s.f.pendingSplits).toEqual([])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(s.contexts[0]!.amendedFrom).toEqual({ numerator: 3, denominator: 1 })
  })

  it('a due row of another ratio that the refresh answer does not list is dropped, with the "no longer reports" warning', async () => {
    const s = await setup()
    await s.f.repos.priceSplitRepo.record(THREE_FOR_ONE, [], null)
    s.f.pendingSplits.push(row({ lastTriedAtMs: Date.now() - 2 * HOUR }))

    const done = await quietly(() => s.record('AAA', []))

    expect(done.out).toEqual({ recorded: 0, pending: 0 })
    expect(done.warned).toEqual(['[splits] AAA: the provider no longer reports the split of 2026-12-15; it is no longer retried'])
    expect(s.f.pendingSplits).toEqual([])
    expect(s.f.priceSplits).toMatchObject([THREE_FOR_ONE])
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
