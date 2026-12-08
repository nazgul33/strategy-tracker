import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { drizzle } from 'drizzle-orm/mysql2'
import mysql from 'mysql2/promise'
import { readFileSync } from 'node:fs'
import * as schema from '../src/db/schema'
import { applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { freshRunIds } from './fresh-run-ids'
import type { NewIbCorrection } from '../src/domain/ib/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describe('recordOwner source', () => {
  test('inserts plainly: no INSERT IGNORE in the split repositories', () => {
    const src = readFileSync('apps/server/src/db/repos-price-splits.ts', 'utf8')
    expect(src).not.toMatch(/\.ignore\(\)/)
  })
})

describeIf('recordOwner on an existing row (real repos, queries captured)', () => {
  const queries: string[] = []
  let pool: mysql.Pool
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    pool = mysql.createPool({ uri: process.env.TEST_DATABASE_URL!, dateStrings: true })
    const db = drizzle(pool, { schema, mode: 'default', logger: { logQuery: (query) => { queries.push(query) } } })
    await applyMigrations(db)
    repos = getRepos(db)
    nextRun = await freshRunIds(db)
  })
  afterAll(async () => { await pool.end() })

  let seq = 0
  const freshTicker = () => 'PI' + `${Date.now()}${seq++}`.slice(-10)
  let nextRun: () => number
  const DAY = '2026-12-15'
  const split = (ticker: string) => ({ ticker, effectiveOn: DAY, numerator: 2, denominator: 1 })
  const entry = (runId: number): NewIbCorrection => ({
    runId, kind: 'split', effectiveOn: DAY, ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null,
  })
  const inserts = () => queries.filter((q) => /insert\s+(ignore\s+)?into\s+`?price_splits/i.test(q))

  test('recordOwner on an existing row answers recorded false without INSERT IGNORE, with and without an answer', async () => {
    const ticker = freshTicker()
    const runId = nextRun()
    expect(await repos.priceSplitRepo.recordOwner(split(ticker))).toEqual({ recorded: true, correctionId: null })
    queries.length = 0

    expect(await repos.priceSplitRepo.recordOwner({ ...split(ticker), numerator: 3 })).toEqual({ recorded: false, correctionId: null })
    expect(await repos.priceSplitRepo.recordOwner({ ...split(ticker), numerator: 3 }, { entry: entry(runId), replaceId: null })).toEqual({ recorded: false, correctionId: null })

    expect(inserts()).toHaveLength(2)
    expect(queries.some((q) => /insert\s+ignore/i.test(q))).toBe(false)
    expect(await repos.ibCorrectionRepo.listForRun(runId)).toEqual([])
    expect(await repos.priceSplitRepo.listForTicker(ticker)).toMatchObject([{ source: 'owner', numerator: 2 }])
  })
})
