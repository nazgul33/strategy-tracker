import { test, expect } from 'bun:test'
import { describeIf } from './db-gate'
import { applyMigrations } from '../src/db/client'
import { allMigrations, withScratch, rows, dumpSchema, type ScratchDb } from './scratch-db-fixture'

const TIMEOUT = 120_000

const recordedCount = async (db: ScratchDb) => Number((await rows(db, 'SELECT COUNT(*) AS n FROM __drizzle_migrations'))[0]!.n)

describeIf('migrations on a fresh database (db)', () => {
  test('a fresh database records every migration and a second boot changes nothing', async () => {
    await withScratch(async (db) => {
      await applyMigrations(db)
      const first = await dumpSchema(db)
      expect(Object.keys(first)).toContain('run_split_events')
      expect(await recordedCount(db)).toBe(allMigrations().length)
      await applyMigrations(db)
      expect(await dumpSchema(db)).toEqual(first)
      expect(await recordedCount(db)).toBe(allMigrations().length)
    })
  }, TIMEOUT)
})
