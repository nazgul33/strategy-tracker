import { test, expect, beforeAll, afterAll } from 'bun:test'
import { describeIf } from './db-gate'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import { getDb, applyMigrations } from '../src/db/client'
import { getBrokerReadRepos } from '../src/db/repos-broker-reads'
import { NO_READS } from '../src/domain/broker/read-outage'

// The migration is run against a database that is one step behind, so it has its own scratch database and never touches the tables other suites share in st_test.
describeIf('db migration 0060: broker_account_reads', () => {
  const SCRATCH = `st_mig60_${Date.now().toString(36)}_${process.pid.toString(36)}`
  let parent: Awaited<ReturnType<typeof getDb>> | undefined
  let scratch: Awaited<ReturnType<typeof getDb>> | undefined
  let created = false
  let before = ''

  beforeAll(async () => {
    if (!/^st_mig60_[a-z0-9]+_[a-z0-9]+$/.test(SCRATCH)) throw new Error(`unexpected scratch db name '${SCRATCH}'`)
    const url = new URL(process.env.TEST_DATABASE_URL!)
    parent = await getDb(url.toString())
    await parent.$client.query(`CREATE DATABASE \`${SCRATCH}\``)
    created = true
    url.pathname = `/${SCRATCH}`
    scratch = await getDb(url.toString())
    // A copy of the migrations folder whose journal stops before 0060 (a later migration may not stay in it: the migrator skips a step older than the newest one applied).
    const src = path.resolve(process.cwd(), 'apps/server/db/migrations')
    before = await mkdtemp(path.join(tmpdir(), 'st-mig60-'))
    await cp(src, before, { recursive: true })
    const journalPath = path.join(before, 'meta/_journal.json')
    const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: { tag: string }[] }
    journal.entries = journal.entries.filter((e) => Number(e.tag.slice(0, 4)) < 60)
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

  test('an account that is there counts as read at the deploy, a retired one gets no row, and one added later has none', async () => {
    await migrate(scratch!, { migrationsFolder: before })
    const account = (nickname: string, retired: string) => sql.raw(`INSERT INTO broker_accounts (nickname, platform, account_last4, secrets_enc, settings_json, retired_at) VALUES ('${nickname}', 'meritz', '7801', 'x', '{}', ${retired})`)
    await scratch!.execute(account('Main', 'NULL'))
    await scratch!.execute(account('Old', 'now()'))
    await applyMigrations(scratch!)
    await scratch!.execute(account('New', 'NULL'))
    const { brokerReadRepo } = getBrokerReadRepos(scratch!)
    const main = (await brokerReadRepo.get(1))!
    expect(Math.abs(Date.now() - main.lastReadAt!)).toBeLessThan(120_000)
    expect(main).toEqual({ ...NO_READS, lastReadAt: main.lastReadAt, lastTriedAt: main.lastReadAt })
    expect(await brokerReadRepo.get(2)).toBeNull()
    expect(await brokerReadRepo.get(3)).toBeNull()
  })
})
