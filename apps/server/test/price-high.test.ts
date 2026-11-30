import { describe, it, expect } from 'bun:test'
import { makeFakes } from './http-fakes'

const DAY = '2026-12-15'

function setup() {
  const f = makeFakes()
  const { priceHistoryRepo } = f.repos
  // The stored row of a day; a figure that is not stored reads null, as the table's column does.
  const row = (tradeDate: string, ticker = 'AAA') => {
    const r = f.priceHistory.find((x) => x.ticker === ticker && x.tradeDate === tradeDate)
    return r ? { open: r.open ?? null, high: r.high ?? null, low: r.low ?? null, close: r.close } : undefined
  }
  return { f, priceHistoryRepo, row }
}

describe('upsertClose (fakes)', () => {
  it('upsertClose stores the high with the close', async () => {
    const { f, priceHistoryRepo, row } = setup()

    await priceHistoryRepo.upsertClose({ ticker: 'aaa', tradeDate: DAY, close: 1_000_000n, high: 1_050_000n })
    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: '2026-12-16', close: 1_010_000n })
    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: '2026-12-17', close: 1_020_000n, high: null })

    expect(row(DAY)).toEqual({ open: null, high: 1_050_000n, low: null, close: 1_000_000n })
    expect(row('2026-12-16')).toEqual({ open: null, high: null, low: null, close: 1_010_000n })
    expect(row('2026-12-17')).toEqual({ open: null, high: null, low: null, close: 1_020_000n })
    expect(f.priceHistory).toHaveLength(3)
    expect((await priceHistoryRepo.listForTicker('AAA')).map((r) => [r.tradeDate, r.close])).toEqual([
      [DAY, 1_000_000n], ['2026-12-16', 1_010_000n], ['2026-12-17', 1_020_000n],
    ])
  })

  it('a later close without a high keeps the stored high', async () => {
    const { f, priceHistoryRepo, row } = setup()
    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: DAY, close: 1_000_000n, high: 1_050_000n })

    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: DAY, close: 1_001_000n })
    expect(row(DAY)).toEqual({ open: null, high: 1_050_000n, low: null, close: 1_001_000n })

    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: DAY, close: 1_002_000n, high: null })
    expect(row(DAY)).toEqual({ open: null, high: 1_050_000n, low: null, close: 1_002_000n })
    expect(f.priceHistory).toHaveLength(1)
  })

  it('a later close with a high replaces it', async () => {
    const { f, priceHistoryRepo, row } = setup()
    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: DAY, close: 1_000_000n, high: 1_050_000n })

    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: DAY, close: 1_001_000n, high: 1_060_000n })

    expect(row(DAY)).toEqual({ open: null, high: 1_060_000n, low: null, close: 1_001_000n })
    expect(f.priceHistory).toHaveLength(1)
  })

  it('it leaves open and low alone on a full bar', async () => {
    const { f, priceHistoryRepo, row } = setup()
    await priceHistoryRepo.upsertBars([{ ticker: 'AAA', tradeDate: DAY, open: 990_000n, high: 1_050_000n, low: 980_000n, close: 1_000_000n }])

    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: DAY, close: 1_001_000n })
    expect(row(DAY)).toEqual({ open: 990_000n, high: 1_050_000n, low: 980_000n, close: 1_001_000n })

    await priceHistoryRepo.upsertClose({ ticker: 'AAA', tradeDate: DAY, close: 1_002_000n, high: 1_060_000n })
    expect(row(DAY)).toEqual({ open: 990_000n, high: 1_060_000n, low: 980_000n, close: 1_002_000n })
    expect(f.priceHistory).toHaveLength(1)
    expect(await priceHistoryRepo.listBars('AAA', DAY, DAY)).toEqual([{ tradeDate: DAY, open: 990_000n, high: 1_060_000n, low: 980_000n, close: 1_002_000n }])
  })
})
