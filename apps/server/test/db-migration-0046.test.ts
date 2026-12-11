import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import { getDb, applyMigrations } from '../src/db/client'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// The migration is run against a database that is one step behind, so it has its own scratch database and never touches the tables other suites share in st_test.
describeIf('db migration 0046: ib_reference_prices.source', () => {
  const SCRATCH = `st_mig46_${Date.now().toString(36)}_${process.pid.toString(36)}`
  let parent: Awaited<ReturnType<typeof getDb>> | undefined
  let scratch: Awaited<ReturnType<typeof getDb>> | undefined
  let created = false
  let before = ''

  beforeAll(async () => {
    if (!/^st_mig46_[a-z0-9]+_[a-z0-9]+$/.test(SCRATCH)) throw new Error(`unexpected scratch db name '${SCRATCH}'`)
    const url = new URL(process.env.TEST_DATABASE_URL!)
    parent = await getDb(url.toString())
    await parent.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    created = true
    url.pathname = `/${SCRATCH}`
    scratch = await getDb(url.toString())
    // A copy of the migrations folder whose journal stops before 0046 (a later migration may not stay in it: the migrator skips a step older than the newest one applied).
    const src = path.resolve(process.cwd(), 'apps/server/db/migrations')
    before = await mkdtemp(path.join(tmpdir(), 'st-mig46-'))
    await cp(src, before, { recursive: true })
    const journalPath = path.join(before, 'meta/_journal.json')
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] }
    journal.entries = journal.entries.filter((e) => Number(e.tag.slice(0, 4)) < 46)
    await writeFile(journalPath, JSON.stringify(journal))
  })

  afterAll(async () => {
    try {
      if (created) await parent!.$client.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``)
    } finally {
      if (before !== '') await rm(before, { recursive: true, force: true })
      await scratch?.$client.end()
      await parent?.$client.end()
    }
  })

  const sourcesOf = async () => {
    const [rows] = (await scratch!.execute(sql`SELECT ticker, source FROM ib_reference_prices ORDER BY ticker`)) as unknown as [{ ticker: string; source: string }[], unknown]
    return rows.map((r) => `${r.ticker}:${r.source}`)
  }

  test('the migration refuses a database holding a last-close reference row and keeps the row; once the row is gone it narrows the column', async () => {
    await migrate(scratch!, { migrationsFolder: before })
    await scratch!.execute(sql`INSERT INTO ib_reference_prices (ticker, trade_date, price, source) VALUES ('OLD', '2026-11-10', 1000000, 'last-close'), ('NEW', '2026-11-10', 2000000, 'premarket')`)
    await expect(applyMigrations(scratch!)).rejects.toThrow()
    expect(await sourcesOf()).toEqual(['NEW:premarket', 'OLD:last-close'])

    await scratch!.execute(sql`DELETE FROM ib_reference_prices WHERE source = 'last-close'`)
    await applyMigrations(scratch!)
    expect(await sourcesOf()).toEqual(['NEW:premarket'])
    await expect(scratch!.execute(sql`INSERT INTO ib_reference_prices (ticker, trade_date, price, source) VALUES ('BAD', '2026-11-10', 1, 'last-close')`)).rejects.toThrow()
  })
})
