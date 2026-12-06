import { describe, test, expect } from 'bun:test'
import type { IbRefPriceRow } from '../src/domain/ib/repo-types'
import { amendmentRatio } from '../src/db/repos-price-splits'
import { makePriceSplitFake, type FakeHistoryRow } from './price-split-fakes'
import { makePriceBarFake } from './price-bar-fakes'
import { candle } from './price-bar-fixture'
import { splitGroupCases, type SplitGroupHarness } from './price-split-group-cases'
import { splitPendingCases } from './price-split-pending-cases'

let seq = 0

async function fakeHarness(): Promise<SplitGroupHarness> {
  const priceHistory: FakeHistoryRow[] = []
  const refs: IbRefPriceRow[] = []
  const bars = makePriceBarFake(() => fake.priceSplits)
  const fake = makePriceSplitFake(priceHistory, refs, bars)
  const ticker = `FG${seq++}`
  return {
    priceSplitRepo: fake.priceSplitRepo,
    priceSplitPendingRepo: fake.priceSplitPendingRepo,
    ticker: () => ticker,
    seedCloses: async (t, rows) => { for (const [tradeDate, close] of rows) priceHistory.push({ ticker: t, tradeDate, close }) },
    closes: async (t) => priceHistory.filter((r) => r.ticker === t).sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : 1)).map((r) => [r.tradeDate, r.close]),
    seedCandle: async (t, day, close) => { await bars.priceBarRepo.store(t, '30m', [candle(day, 0, { close })], day, await bars.priceBarRepo.providerSplitsKey(t)) },
    candleCloses: async (t) => (await bars.priceBarRepo.simBars(t, '2000-01-01', '2100-01-01')).map((r) => r.close),
    seedRef: async (t, tradeDate, price) => { refs.push({ ticker: t, tradeDate, price, source: 'last-close' }) },
    refPrice: async (t, day) => refs.find((r) => r.ticker === t && r.tradeDate === day)?.price,
  }
}

splitGroupCases('fake recordGroup and record', fakeHarness, { concurrent: false })

splitPendingCases('fake price_split_pending', async () => {
  const h = await fakeHarness()
  return { priceSplitPendingRepo: h.priceSplitPendingRepo, ticker: () => `FP${seq++}`, tick: () => Bun.sleep(5) }
})

describe('amendmentRatio', () => {
  test('amendmentRatio reduces old over new and refuses a part over MAX_SPLIT_PART', () => {
    expect(amendmentRatio({ numerator: 2, denominator: 1 }, { numerator: 3, denominator: 1 })).toEqual({ numerator: 3, denominator: 2 })
    expect(amendmentRatio({ numerator: 3, denominator: 2 }, { numerator: 2, denominator: 1 })).toEqual({ numerator: 4, denominator: 3 })
    expect(amendmentRatio({ numerator: 1, denominator: 10 }, { numerator: 1, denominator: 5 })).toEqual({ numerator: 2, denominator: 1 })
    expect(() => amendmentRatio({ numerator: 999_983, denominator: 1 }, { numerator: 1, denominator: 999_979 })).toThrow()
  })
})
