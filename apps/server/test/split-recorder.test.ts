import { describe, it, expect } from 'bun:test'
import { makeSplitRecorder } from '../src/market/splits'
import { AS_RECORDED, bar, NEW, OLD, quietly, setup, SPLIT } from './split-recorder-fixture'

describe('makeSplitRecorder', () => {
  it('records a new split with one refresh from the oldest stored day', async () => {
    const s = await setup()

    expect(await quietly(() => s.record('AAA', [SPLIT]))).toEqual({ out: { recorded: 1, pending: 0 }, logged: 0, warned: [] })

    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15']])
    expect(s.told).toEqual([[AS_RECORDED, false]])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    const closes = await s.closes()
    expect(Object.keys(closes)).toHaveLength(11)
    expect(Object.values(closes).every((c) => c === NEW)).toBe(true)
  })
  it('rewrites the last-close reference price of the split day from the refreshed close of the day before', async () => {
    const s = await setup({ today: '2026-12-15' })
    s.provider.closes['2026-12-11'] = 99_000n // the trading day before Monday the 14th
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'AAA', tradeDate: '2026-12-14', price: 198_000n, source: 'last-close' })
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'AAA', tradeDate: '2026-12-11', price: 199_000n, source: 'last-close' })

    expect(await s.record('AAA', [{ ...SPLIT, date: '2026-12-14' }])).toEqual({ recorded: 1, pending: 0 })

    expect(s.written).toEqual([{ day: '2026-12-14', bars: 10, ref: { tradeDate: '2026-12-14', price: 99_000n } }])
    expect((await s.f.repos.ibRefPriceRepo.get('AAA', '2026-12-14'))?.price).toBe(99_000n)
    expect((await s.f.repos.ibRefPriceRepo.get('AAA', '2026-12-11'))?.price).toBe(199_000n)
  })

  it('warns once when the refresh does not cover a stored day before the split, and adjusts the left-out days by the ratio', async () => {
    const s = await setup()
    s.provider.missing = new Set(['2026-12-03', '2026-12-08', '2026-12-15']) // the last one is not before the split

    const done = await quietly(() => s.record('AAA', [SPLIT]))

    expect(done.out).toEqual({ recorded: 1, pending: 0 })
    expect(done.logged).toBe(0)
    expect(done.warned).toHaveLength(1)
    for (const part of ['AAA', '2026-12-15', '2 stored day']) expect(done.warned[0]).toContain(part)
    expect(done.warned[0]).toContain('adjusted')
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(s.told).toEqual([[AS_RECORDED, false]])
    const closes = await s.closes()
    expect([closes['2026-12-02'], closes['2026-12-03'], closes['2026-12-08'], closes['2026-12-09']]).toEqual([NEW, NEW, NEW, NEW])
  })

  it('a failed refresh records nothing and counts as pending', async () => {
    const s = await setup()
    s.provider.fail = true
    const before = await s.closes()

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 1 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(await s.closes()).toEqual(before)
    expect(s.told).toEqual([])

    // the next request that reports the split records it
    s.provider.fail = false
    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })

  it('a failed write counts as pending', async () => {
    const s = await setup()
    s.f.repos.priceSplitRepo.recordGroup = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 1 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(Object.values(await s.closes()).every((c) => c === OLD)).toBe(true)
    expect(s.told).toEqual([])
  })

  it('a failed read of what is stored counts every reported split as pending', async () => {
    const s = await setup()
    s.f.repos.priceHistoryRepo.oldestDate = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT, { ...SPLIT, date: '2026-12-10' }, { ...SPLIT, date: '2026-12-17' }]))

    expect(failed.out).toEqual({ recorded: 0, pending: 2 })
    expect(failed.logged).toBe(1)
    expect(s.calls).toEqual([])
  })

  it('the recorder never reads the stored rows: a throwing priceHistoryRepo.listForTicker changes nothing', async () => {
    const s = await setup()
    s.f.repos.priceHistoryRepo.oldestDate = async () => '2026-12-01' // the fake reads its own listForTicker for this
    s.f.repos.priceHistoryRepo.listForTicker = async () => { throw new Error('db down') }

    const done = await quietly(() => s.record('AAA', [SPLIT]))

    expect(done.out).toEqual({ recorded: 1, pending: 0 })
    expect(done.logged).toBe(0)
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(s.f.priceHistory.every((r) => r.close === NEW)).toBe(true)
  })

  it('a throwing onRecorded does not undo the record', async () => {
    const s = await setup()
    const record = makeSplitRecorder({
      cycleStarts: async () => [],
      fetchBars: s.fetchBars, repos: s.f.repos, today: () => s.today,
      onRecorded: async () => { throw new Error('telegram down') },
    })

    const done = await quietly(() => record('AAA', [SPLIT]))

    expect(done.out).toEqual({ recorded: 1, pending: 0 })
    expect(done.logged).toBe(1)
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })

  it('two new splits are recorded oldest first', async () => {
    const s = await setup()

    expect(await s.record('AAA', [SPLIT, { date: '2026-12-03', numerator: 1, denominator: 4 }])).toEqual({ recorded: 2, pending: 0 })

    expect(s.written.map((w) => w.day)).toEqual(['2026-12-03', '2026-12-15'])
    expect(s.told.map(([split]) => split.effectiveOn)).toEqual(['2026-12-03', '2026-12-15'])
    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15'], ['AAA', '2026-12-01', '2026-12-15']])
    expect(s.f.priceSplits).toMatchObject([
      { effectiveOn: '2026-12-03', numerator: 1, denominator: 4, source: 'provider' },
      { effectiveOn: '2026-12-15', numerator: 2, denominator: 1, source: 'provider' },
    ])
  })

  it('a split that fails does not stop a later one', async () => {
    const s = await setup()
    const recordGroup = s.f.repos.priceSplitRepo.recordGroup
    s.f.repos.priceSplitRepo.recordGroup = async (ticker, splits, bars, refs, from) => {
      if (splits.some((x) => x.effectiveOn === '2026-12-03')) throw new Error('db down')
      return recordGroup(ticker, splits, bars, refs, from)
    }

    const mixed = await quietly(() => s.record('AAA', [{ date: '2026-12-03', numerator: 1, denominator: 4 }, SPLIT]))

    expect(mixed.out).toEqual({ recorded: 1, pending: 1 })
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: '2026-12-15' }])
  })

  it('a split the owner entered is replaced by the provider\'s, and onRecorded is told', async () => {
    const s = await setup()
    expect(await s.f.repos.priceSplitRepo.recordOwner({ ...AS_RECORDED, numerator: 3, denominator: 2 })).toEqual({ recorded: true, correctionId: null })

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(s.calls).toEqual([['AAA', '2026-12-01', '2026-12-15']])
    expect(s.told).toEqual([[AS_RECORDED, true]])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(Object.values(await s.closes()).every((c) => c === NEW)).toBe(true)
  })

  it('a split another writer recorded first counts as neither recorded nor pending', async () => {
    const s = await setup()
    // the other writer's record lands between this recorder's read and its write
    const { record, recordGroup } = s.f.repos.priceSplitRepo
    s.f.repos.priceSplitRepo.recordGroup = async (ticker, splits, bars, refs, from) => {
      for (const x of splits) await record(x, [], null)
      return recordGroup(ticker, splits, bars, refs, from)
    }

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 0, pending: 0 })

    expect(s.told).toEqual([])
    expect(s.f.priceSplits).toHaveLength(1)
  })

  it('never stores a bar outside the refreshed days', async () => {
    const s = await setup()
    s.provider.extra = [bar('2026-12-16'), bar('2026-11-30')]

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    const days = Object.keys(await s.closes())
    expect(days.filter((d) => d < '2026-12-01' || d > '2026-12-15')).toEqual([])
  })

  it('writes the bars under the split\'s ticker', async () => {
    const s = await setup()

    expect(await s.record('aaa', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(new Set(s.f.priceHistory.map((r) => r.ticker))).toEqual(new Set(['AAA']))
    expect(s.f.priceHistory.every((r) => r.close === NEW)).toBe(true)
  })
})
