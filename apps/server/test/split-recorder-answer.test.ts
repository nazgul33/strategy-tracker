import { describe, it, expect } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import { AS_RECORDED, NEW, quietly, setup, SPLIT } from './split-recorder-fixture'

// The refresh answer covers the ticker's whole stored history and lists every split in it, also ones the request that
// triggered the pass did not report (the daily request looks ten days back).
const OLDER: SplitEvent = { date: '2026-12-03', numerator: 1, denominator: 4 }
const OLDER_RECORDED = { ticker: 'AAA', effectiveOn: '2026-12-03', numerator: 1, denominator: 4 }

describe('makeSplitRecorder: the splits of the refresh answer', () => {
  it('a refresh answer\'s older split is recorded in the same pass and announced', async () => {
    const s = await setup()
    s.provider.splits = [SPLIT, OLDER]

    expect(await quietly(() => s.record('AAA', [SPLIT]))).toEqual({ out: { recorded: 2, pending: 0 }, logged: 0, warned: [] })

    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15']])
    // oldest first, both with the bars of the one fetch, each with the refreshed close of the day before it for a last-close reference price
    expect(s.written).toEqual([{ day: '2026-12-03', bars: 11, ref: { tradeDate: '2026-12-03', price: NEW } }, { day: '2026-12-15', bars: 11, ref: { tradeDate: '2026-12-15', price: NEW } }])
    expect(s.told).toEqual([[OLDER_RECORDED, false], [AS_RECORDED, false]])
    expect(s.f.priceSplits).toMatchObject([{ ...OLDER_RECORDED, source: 'provider' }, { ...AS_RECORDED, source: 'provider' }])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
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
    await known.f.repos.priceSplitRepo.record(OLDER_RECORDED, [], null)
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

  it('two reported splits that the first refresh answer lists are recorded with that one fetch', async () => {
    const s = await setup()
    s.provider.splits = [OLDER, SPLIT]

    expect(await s.record('AAA', [SPLIT, OLDER])).toEqual({ recorded: 2, pending: 0 })

    expect(s.calls).toHaveLength(1)
    expect(s.written.map((w) => w.day)).toEqual(['2026-12-03', '2026-12-15'])
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-12-03', '2026-12-15'])
  })

  it('an older split of the answer that cannot be written keeps the reported one unrecorded, so the next request finds both again', async () => {
    const s = await setup()
    s.provider.splits = [OLDER, SPLIT]
    const recordGroup = s.f.repos.priceSplitRepo.recordGroup
    s.f.repos.priceSplitRepo.recordGroup = async (ticker, splits, bars, refs, from) => {
      if (splits.some((x) => x.effectiveOn === OLDER.date)) throw new Error('db down')
      return recordGroup(ticker, splits, bars, refs, from)
    }

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 2 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(s.told).toEqual([])
    s.f.repos.priceSplitRepo.recordGroup = recordGroup
    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 2, pending: 0 })
  })

  it('a split recorded without a fetch reads no answer, so nothing joins it', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' })
    s.provider.splits = [OLDER]
    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })
    expect(s.calls).toEqual([])
    expect(s.f.priceSplits.map((r) => r.effectiveOn)).toEqual(['2026-12-15'])
  })
})

describe('makeSplitRecorder: a recorded split reported with another ratio', () => {
  it('a reported split whose recorded ratio differs is amended, with no warning', async () => {
    const s = await setup()
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [], null)
    s.written.length = 0

    const done = await quietly(() => s.record('AAA', [{ ...SPLIT, numerator: 3 }]))

    expect(done.out).toEqual({ recorded: 1, pending: 0 })
    expect(done.logged).toBe(0)
    expect(done.warned).toEqual([])
    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15']])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, numerator: 3, source: 'provider' }])
    expect(s.contexts[0]!.amendedFrom).toEqual({ numerator: 2, denominator: 1 })
    expect(s.contexts[0]!.announce).toBe(true)
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })

  it('the same ratio, in lowest terms or not, is not warned about, and neither is an owner\'s row with another ratio', async () => {
    const s = await setup()
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [], null)
    for (const again of [SPLIT, { ...SPLIT, numerator: 4, denominator: 2 }]) {
      expect(await quietly(() => s.record('AAA', [again]))).toEqual({ out: { recorded: 0, pending: 0 }, logged: 0, warned: [] })
    }
    const owned = await setup()
    expect(await owned.f.repos.priceSplitRepo.recordOwner({ ...AS_RECORDED, numerator: 3, denominator: 2 })).toEqual({ recorded: true, correctionId: null })
    expect(await quietly(() => owned.record('AAA', [SPLIT]))).toEqual({ out: { recorded: 1, pending: 0 }, logged: 0, warned: [] })
  })
})
