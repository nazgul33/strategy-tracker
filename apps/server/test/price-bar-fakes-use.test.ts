import { describe } from 'bun:test'
import { candle } from './price-bar-fixture'
import { makePriceBarFakes } from './price-bar-fakes'
import { useCases } from './price-bar-use-cases'

describe('price bar fake: use dates, the sim source and the two deleters', () => {
  useCases(async () => {
    const f = makePriceBarFakes()
    return {
      repo: f.priceBarRepo,
      seedBar: async (ticker, size, tradeDate) => {
        await f.priceBarRepo.store(ticker, size, [candle(tradeDate, 0)], tradeDate, '')
      },
    }
  })
})
