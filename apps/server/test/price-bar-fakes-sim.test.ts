import { describe } from 'bun:test'
import { makePriceBarFakes } from './price-bar-fakes'
import { simBarsCases } from './price-bar-sim-cases'

describe('price bar fake: simBars', () => {
  simBarsCases(async () => ({ repo: makePriceBarFakes().priceBarRepo }))
})
