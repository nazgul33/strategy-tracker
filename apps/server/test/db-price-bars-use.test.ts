import { describe, beforeAll, afterEach } from 'bun:test'
import { inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { candle } from './price-bar-fixture'
import { freshBarTicker } from './price-bar-ticker'
import { useCases } from './price-bar-use-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price bar repository: use dates, the sim source and the two deleters (real repos)', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const used: string[] = []
  afterEach(async () => {
    if (!used.length) return
    await db.delete(s.priceBars).where(inArray(s.priceBars.ticker, used))
    await db.delete(s.priceBarTickers).where(inArray(s.priceBarTickers.ticker, used))
    used.length = 0
  })

  useCases(async () => {
    const names = new Map<string, string>()
    return {
      repo: repos.priceBarRepo,
      // each label of a case is a ticker of its own, so that no other test's rows meet these
      name: (label) => names.get(label) ?? (names.set(label, freshBarTicker('U', used)), names.get(label)!),
      seedBar: async (ticker, size, tradeDate) => {
        await repos.priceBarRepo.store(ticker, size, [candle(tradeDate, 0)], tradeDate, '')
      },
    }
  })
})
