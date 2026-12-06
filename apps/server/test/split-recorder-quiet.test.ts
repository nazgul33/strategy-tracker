import { describe, it, expect } from 'bun:test'
import { makeSplitRecorder } from '../src/market/splits'
import { AS_RECORDED, OLD, setup, SPLIT } from './split-recorder-fixture'

// The three ways no stored price is dated before a reported split (its `ticker`, dated `on`), each run through the recorder.
async function recordedWithoutFetch() {
  const cases = [
    { s: await setup(), ticker: 'ZZZ', on: '2026-12-15' }, // a ticker with no prices
    { s: await setup(), ticker: 'AAA', on: '2026-11-30' }, // a split before the oldest stored day
    { s: await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' }), ticker: 'AAA', on: '2026-12-15' }, // on the oldest stored day
  ]
  for (const c of cases) expect(await c.s.record(c.ticker, [{ ...SPLIT, date: c.on }])).toEqual({ recorded: 1, pending: 0 })
  return cases
}

describe('makeSplitRecorder: nothing to fetch', () => {
  it('ignores a split already recorded as the provider\'s and a future split', async () => {
    const recorded = await setup()
    await recorded.f.repos.priceSplitRepo.record(AS_RECORDED, [])
    expect(await recorded.record('AAA', [SPLIT])).toEqual({ recorded: 0, pending: 0 })
    expect(recorded.calls).toEqual([])
    expect(recorded.written).toEqual([])
    expect(recorded.told).toEqual([])

    const future = await setup()
    expect(await future.record('AAA', [{ ...SPLIT, date: '2026-12-17' }])).toEqual({ recorded: 0, pending: 0 })
    expect(future.calls).toEqual([])
    expect(future.written).toEqual([])
    expect(future.f.priceSplits).toEqual([])
  })

  it('an empty report with nothing pending reads the pending rows once and answers { 0, 0 }', async () => {
    const s = await setup()
    const reads: string[] = []
    s.f.repos.priceSplitPendingRepo.list = async () => { reads.push('pending'); return [] }
    s.f.repos.priceSplitRepo.listForTicker = async () => { reads.push('splits'); return [] }
    s.f.repos.priceHistoryRepo.oldestDate = async () => { reads.push('oldest day'); return null }
    s.f.repos.priceHistoryRepo.listForTicker = async () => { reads.push('prices'); return [] }
    const record = makeSplitRecorder({ cycleStarts: async () => [], fetchBars: s.fetchBars, repos: s.f.repos, today: () => { reads.push('today'); return s.today } })

    expect(await record('AAA', [])).toEqual({ recorded: 0, pending: 0 })

    expect(reads).toEqual(['pending'])
    expect(s.calls).toEqual([])
    expect(s.written).toEqual([])
  })

  it('records without a fetch when no stored price is dated before the split', async () => {
    for (const { s, ticker, on } of await recordedWithoutFetch()) {
      expect(s.calls).toEqual([])
      expect(s.written).toEqual([{ day: on, bars: 0 }])
      expect(s.f.priceSplits).toMatchObject([{ ticker, effectiveOn: on, numerator: 2, denominator: 1, source: 'provider' }])
      expect(s.f.priceHistory.every((r) => r.close === OLD)).toBe(true)
    }
  })

  it('a record without a fetch leaves a stored last-close reference price of the split day unchanged', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' }) // no stored price before the split day
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'AAA', tradeDate: '2026-12-15', price: 198_000n, source: 'last-close' })

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(s.written).toEqual([{ day: '2026-12-15', bars: 0 }])
    expect(await s.f.repos.ibRefPriceRepo.get('AAA', '2026-12-15')).toMatchObject({ price: 198_000n, source: 'last-close' })
  })

  it('a split recorded without a fetch runs the steps alone, with no notice', async () => {
    for (const { s, on } of await recordedWithoutFetch()) {
      expect(s.told.map(([split]) => split.effectiveOn)).toEqual([on])
      expect(s.contexts).toMatchObject([{ announce: false, alone: true }])
    }
  })

  it('calls onRecorded(split, true) when a no-fetch record replaces an owner\'s split', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-15' }) // no stored price before the split day
    expect(await s.f.repos.priceSplitRepo.recordOwner({ ...AS_RECORDED, numerator: 3, denominator: 2 })).toEqual({ recorded: true, correctionId: null })

    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(s.calls).toEqual([])
    expect(s.told).toEqual([[AS_RECORDED, true]])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
  })
})
