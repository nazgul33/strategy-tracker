import { describe, it, expect } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import type { PendingSplitRow } from '../src/domain/repo-types'
import { AS_RECORDED, NEW, OLD, quietly, setup, SPLIT } from './split-recorder-fixture'

const OLDER_RECORDED = { ticker: 'AAA', effectiveOn: '2026-12-03', numerator: 1, denominator: 4 }
const OLDER_NOW: SplitEvent = { date: '2026-12-03', numerator: 1, denominator: 5 }
const THREE_FOR_ONE: SplitEvent = { ...SPLIT, numerator: 3 }

const HOUR = 3_600_000
const RECORDED_THREE = { ...AS_RECORDED, numerator: 3 }
const row = (over: Partial<PendingSplitRow>): PendingSplitRow => ({
  ticker: 'AAA', effectiveOn: SPLIT.date, numerator: 2, denominator: 1, quiet: false, firstSeenAtMs: Date.now() - 5 * HOUR, lastTriedAtMs: Date.now() - 2 * HOUR, ...over,
})

describe('makeSplitRecorder: a provider\'s split reported with another ratio is amended', () => {
  it('a joined split of the refresh answer with another ratio than its row is amended too (157.3)', async () => {
    const s = await setup()
    await s.f.repos.priceSplitRepo.record(OLDER_RECORDED, [])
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
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [])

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
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [])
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
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [])

    expect(await s.record('AAA', [THREE_FOR_ONE], { quiet: true })).toEqual({ recorded: 1, pending: 0 })

    expect(s.contexts).toMatchObject([{ announce: true, amendedFrom: { numerator: 2, denominator: 1 }, older: [] }])
  })

  it('a reported split whose recorded ratio differs is amended, with no warning', async () => {
    const s = await setup()
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [])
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
    await s.f.repos.priceSplitRepo.record(AS_RECORDED, [])
    for (const again of [SPLIT, { ...SPLIT, numerator: 4, denominator: 2 }]) {
      expect(await quietly(() => s.record('AAA', [again])), `${again.numerator} for ${again.denominator}`).toEqual({ out: { recorded: 0, pending: 0 }, logged: 0, warned: [] })
    }
    const owned = await setup()
    expect(await owned.f.repos.priceSplitRepo.recordOwner({ ...AS_RECORDED, numerator: 3, denominator: 2 })).toEqual({ recorded: true, correctionId: null })
    expect(await quietly(() => owned.record('AAA', [SPLIT]))).toEqual({ out: { recorded: 1, pending: 0 }, logged: 0, warned: [] })
  })

  it('a due row whose day has the provider\'s row of another ratio is amended and removed, with no warning', async () => {
    const s = await setup() // the real clock: the fake repository stamps its rows with it
    await s.f.repos.priceSplitRepo.record(RECORDED_THREE, [])
    s.provider.splits = [SPLIT]
    s.f.pendingSplits.push(row({}))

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
    await s.f.repos.priceSplitRepo.record(RECORDED_THREE, [])
    s.f.pendingSplits.push(row({}))

    const done = await quietly(() => s.record('AAA', []))

    expect(done.out).toEqual({ recorded: 0, pending: 0 })
    expect(done.warned).toEqual(['[splits] AAA: the provider no longer reports the split of 2026-12-15; it is no longer retried'])
    expect(s.f.pendingSplits).toEqual([])
    expect(s.f.priceSplits).toMatchObject([RECORDED_THREE])
  })
})
