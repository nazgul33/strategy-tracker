import { describe, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { candle } from './price-bar-fixture'
import { splitGroupCases, type SplitGroupHarness } from './price-split-group-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('recordGroup and record on the real repos', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const harness = async (): Promise<SplitGroupHarness> => {
    const { priceSplitRepo, priceSplitPendingRepo, priceHistoryRepo, priceBarRepo, ibRefPriceRepo } = repos
    return {
      priceSplitRepo, priceSplitPendingRepo,
      ticker: () => 'PG' + `${Date.now()}${seq++}`.slice(-10),
      seedCloses: async (t, rows) => { await priceHistoryRepo.upsertMany(rows.map(([tradeDate, close]) => ({ ticker: t, tradeDate, close }))) },
      closes: async (t) => (await priceHistoryRepo.listForTicker(t)).map((r) => [r.tradeDate, r.close]),
      seedCandle: async (t, day, close) => { await priceBarRepo.store(t, '30m', [candle(day, 0, { close })], day, await priceBarRepo.providerSplitsKey(t)) },
      candleCloses: async (t) => (await priceBarRepo.simBars(t, '2000-01-01', '2100-01-01')).map((r) => r.close),
      seedRef: async (t, tradeDate, price) => { await ibRefPriceRepo.insertIfAbsent({ ticker: t, tradeDate, price, source: 'last-close' }) },
      refPrice: async (t, day) => (await ibRefPriceRepo.get(t, day))?.price,
    }
  }

  splitGroupCases('real recordGroup and record', harness, { concurrent: true })
})
