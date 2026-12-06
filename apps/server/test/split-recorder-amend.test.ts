import { describe, it, expect } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import { AS_RECORDED, NEW, OLD, quietly, setup, SPLIT } from './split-recorder-fixture'

const OLDER_RECORDED = { ticker: 'AAA', effectiveOn: '2026-12-03', numerator: 1, denominator: 4 }
const OLDER_NOW: SplitEvent = { date: '2026-12-03', numerator: 1, denominator: 5 }
const THREE_FOR_ONE: SplitEvent = { ...SPLIT, numerator: 3 }

describe('makeSplitRecorder: a provider\'s split reported with another ratio is amended', () => {
  it('a joined split of the refresh answer with another ratio than its row is amended too (157.3)', async () => {
    const s = await setup()
    await s.f.repos.priceSplitRepo.record(OLDER_RECORDED, [], null)
    s.provider.splits = [OLDER_NOW, SPLIT]

    const done = await quietly(() => s.record('AAA', [SPLIT]))

    expect(done.out).toEqual({ recorded: 2, pending: 0 })
    expect(done.logged).toBe(0)
    expect(done.warned).toEqual([])
    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15']])
    expect(s.f.priceSplits).toMatchObject([{ ...OLDER_RECORDED, numerator: 1, denominator: 5, source: 'provider' }, { ...AS_RECORDED, source: 'provider' }])
    expect(s.contexts.map((c) => [c.amendedFrom, c.announce, c.refreshed])).toEqual([[{ numerator: 1, denominator: 4 }, true, true], [null, true, true]])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })

  it('an amendment with no stored price before it changes only the row and runs the chain, refreshed false', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' })
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [], null)

    const done = await quietly(() => s.record('AAA', [THREE_FOR_ONE]))

    expect(done.out).toEqual({ recorded: 1, pending: 0 })
    expect(done.warned).toEqual([])
    expect(s.calls).toEqual([])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, numerator: 3, source: 'provider' }])
    expect(s.told).toEqual([[{ ...AS_RECORDED, numerator: 3 }, false]])
    expect(s.contexts).toMatchObject([{ amendedFrom: { numerator: 2, denominator: 1 }, announce: true, refreshed: false }])
    expect(Object.values(await s.closes()).every((c) => c === OLD)).toBe(true)
  })

  it('an amendment that cannot be written stays pending, with one error line and no warning', async () => {
    const s = await setup()
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [], null)
    const recordGroup = s.f.repos.priceSplitRepo.recordGroup
    s.f.repos.priceSplitRepo.recordGroup = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [THREE_FOR_ONE]))

    expect(failed.out).toEqual({ recorded: 0, pending: 1 })
    expect(failed.logged).toBe(1)
    expect(failed.warned).toEqual([])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, numerator: 2 }])
    expect(s.f.pendingSplits).toMatchObject([{ ticker: 'AAA', effectiveOn: SPLIT.date, numerator: 3, denominator: 1, quiet: false }])
    expect(s.told).toEqual([])

    s.f.repos.priceSplitRepo.recordGroup = recordGroup
    s.provider.splits = [THREE_FOR_ONE]
    expect(await s.record('AAA', [], { retryAll: true })).toEqual({ recorded: 1, pending: 0 })
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, numerator: 3 }])
    expect(s.f.pendingSplits).toEqual([])
  })

  it('a quiet call\'s amendment is announced', async () => {
    // today is long after the split and no IB run is on it: a new quiet record would send nothing
    const fresh = await setup({ today: '2027-03-01' })
    await fresh.record('AAA', [SPLIT], { quiet: true })
    expect(fresh.contexts).toMatchObject([{ announce: false, amendedFrom: null }])

    const s = await setup({ today: '2027-03-01' })
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [], null)

    expect(await s.record('AAA', [THREE_FOR_ONE], { quiet: true })).toEqual({ recorded: 1, pending: 0 })

    expect(s.contexts).toMatchObject([{ announce: true, amendedFrom: { numerator: 2, denominator: 1 }, older: [] }])
  })
})
