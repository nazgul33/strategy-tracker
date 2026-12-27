import { describe, it, expect } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import { ctxOf } from './recorded-ctx'
import { AS_RECORDED, NEW, quietly, setup, SPLIT } from './split-recorder-fixture'

// The refresh answer covers the ticker's whole stored history and lists every split in it, also ones the request that
// triggered the pass did not report (the daily request looks ten days back).
const OLDER: SplitEvent = { date: '2026-12-03', numerator: 1, denominator: 4 }
const OLDER_RECORDED = { ticker: 'AAA', effectiveOn: '2026-12-03', numerator: 1, denominator: 4 }

describe('makeSplitRecorder: the splits of the refresh answer', () => {
  it('a refresh answer\'s older split, reported too or not, is recorded in the same pass with that one fetch and one write, and announced', async () => {
    for (const reported of [[SPLIT], [SPLIT, OLDER]]) {
      const s = await setup()
      s.provider.splits = [SPLIT, OLDER]

      expect(await quietly(() => s.record('AAA', reported)), `${reported.length} reported`).toEqual({ out: { recorded: 2, pending: 0 }, logged: 0, warned: [] })

      expect(s.calls, `${reported.length} reported`).toEqual([['AAA', '2026-12-01', '2026-12-15']])
      // oldest first, both with the bars of the one fetch, in one write bounded by the oldest stored day
      expect(s.written, `${reported.length} reported`).toEqual([{ day: '2026-12-03', bars: 11 }, { day: '2026-12-15', bars: 11 }])
      expect(s.groups, `${reported.length} reported`).toEqual({ calls: 1, from: ['2026-12-01'] })
      expect(s.told, `${reported.length} reported`).toEqual([[OLDER_RECORDED, false], [AS_RECORDED, false]])
      expect(s.contexts, `${reported.length} reported`).toEqual([ctxOf(false), ctxOf(false)])
      expect(s.f.priceSplits, `${reported.length} reported`).toMatchObject([{ ...OLDER_RECORDED, source: 'provider' }, { ...AS_RECORDED, source: 'provider' }])
      expect(Object.values(await s.closes()).every((c) => c === NEW), `${reported.length} reported`).toBe(true)
    }
  })

  it('a split the refresh answer lists after today is not recorded', async () => {
    const s = await setup() // today is 2026-12-16
    s.provider.splits = [SPLIT, { date: '2026-12-17', numerator: 3, denominator: 1 }, { date: '2026-12-16', numerator: 5, denominator: 1 }]

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 2, pending: 0 })

    expect(s.f.priceSplits.map((r) => r.effectiveOn)).toEqual(['2026-12-15', '2026-12-16'])
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-12-15', '2026-12-16'])
  })

  it('a split of the answer that is recorded as the provider\'s is left alone; an owner\'s is replaced', async () => {
    const known = await setup()
    await known.f.repos.priceSplitRepo.record(OLDER_RECORDED, [])
    known.written.length = 0
    known.provider.splits = [OLDER, SPLIT]
    expect(await known.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })
    expect(known.written.map((w) => w.day)).toEqual(['2026-12-15'])
    expect(known.told).toEqual([[AS_RECORDED, false]])

    const owned = await setup()
    expect(await owned.f.repos.priceSplitRepo.recordOwner({ ...OLDER_RECORDED, numerator: 1, denominator: 5 })).toEqual({ recorded: true, correctionId: null })
    owned.provider.splits = [OLDER, SPLIT]
    expect(await owned.record('AAA', [SPLIT])).toEqual({ recorded: 2, pending: 0 })
    expect(owned.told).toEqual([[OLDER_RECORDED, true], [AS_RECORDED, false]])
    expect(owned.f.priceSplits).toMatchObject([{ ...OLDER_RECORDED, source: 'provider' }, { ...AS_RECORDED, source: 'provider' }])
  })

  it('an older split of the answer that cannot be written keeps the reported one unrecorded, so the next request finds both again', async () => {
    const s = await setup()
    s.provider.splits = [OLDER, SPLIT]
    const recordGroup = s.f.repos.priceSplitRepo.recordGroup
    s.f.repos.priceSplitRepo.recordGroup = async (ticker, splits, bars, from) => {
      if (splits.some((x) => x.effectiveOn === OLDER.date)) throw new Error('db down')
      return recordGroup(ticker, splits, bars, from)
    }

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 2 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(s.told).toEqual([])
    s.f.repos.priceSplitRepo.recordGroup = recordGroup
    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 0, pending: 2 }) // both rows were just tried: the request's report waits for the hour
    expect(await s.record('AAA', [SPLIT], { retryAll: true })).toEqual({ recorded: 2, pending: 0 })
  })
})
