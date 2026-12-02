import { describe, beforeAll, afterEach } from 'bun:test'
import { inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { Db } from '../src/db/db-type'
import { freshBarTicker } from './price-bar-ticker'
import { simBarsCases } from './price-bar-sim-cases'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price bar repository: simBars (real repos)', () => {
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
    used.length = 0
  })

  simBarsCases(async () => {
    const names = new Map<string, string>()
    return {
      repo: repos.priceBarRepo,
      name: (label) => names.get(label) ?? (names.set(label, freshBarTicker('S', used)), names.get(label)!),
    }
  })
})
