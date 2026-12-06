import { describe, it, expect } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import { ctxOf } from './recorded-ctx'
import { NEW, OLD, quietly, setup, SPLIT } from './split-recorder-fixture'

const OLDER: SplitEvent = { date: '2026-12-03', numerator: 1, denominator: 4 }

describe('makeSplitRecorder: a group is one write', () => {
  it('a group is written by one recordGroup call: the reported split and the joined ones, oldest first', async () => {
    const s = await setup()
    s.provider.splits = [OLDER]

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 2, pending: 0 })

    expect(s.groups.calls).toBe(1)
    expect(s.written.map((w) => w.day)).toEqual(['2026-12-03', '2026-12-15'])
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-12-03', '2026-12-15'])
  })

  it('a failed group write records none and counts every member pending once', async () => {
    const s = await setup()
    s.provider.splits = [OLDER]
    s.f.repos.priceSplitRepo.recordGroup = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 2 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(Object.values(await s.closes()).every((c) => c === OLD)).toBe(true)
    expect(s.told).toEqual([])
  })

  it('a day that fails in two refreshes of one call counts once', async () => {
    const s = await setup()
    s.provider.splits = [{ date: '2026-12-05', numerator: 3, denominator: 1 }] // listed by both refreshes
    s.f.repos.priceSplitRepo.recordGroup = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [OLDER, { ...SPLIT, date: '2026-12-10' }]))

    expect(s.calls).toHaveLength(2)
    expect(failed.out).toEqual({ recorded: 0, pending: 3 }) // 12-03, 12-05 and 12-10, not 4
    expect(failed.logged).toBe(2)
  })

  it('the group is written with the oldest stored day as the bound of the history adjustment', async () => {
    const s = await setup()

    await s.record('AAA', [SPLIT])

    expect(s.groups.from).toEqual(['2026-12-01'])
  })

  it('a split with no stored price before it is written with its own day as the bound', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-15' })

    await s.record('AAA', [SPLIT])

    expect(s.groups.from).toEqual(['2026-12-15'])
  })

  it('a day stored between the read of the oldest day and the write, on the provider’s basis, is not adjusted again', async () => {
    const s = await setup()
    const write = s.f.repos.priceSplitRepo.recordGroup
    s.f.repos.priceSplitRepo.recordGroup = async (...args) => {
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'AAA', tradeDate: '2026-11-20', close: NEW }])
      return write(...args)
    }

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect((await s.closes())['2026-11-20']).toBe(NEW)
    expect((await s.closes())['2026-12-01']).toBe(NEW)
  })

  it('the context: replacedOwner, refreshed, announce true, older [], amendedFrom null', async () => {
    const s = await setup()

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(s.contexts).toEqual([ctxOf(false)])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })
})
