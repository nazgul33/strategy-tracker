import { test, expect } from 'bun:test'
import { describeIf } from './db-gate'
import { applyMigrations } from '../src/db/client'
import {
  RENAMES, allMigrations, withScratch, rows, dumpSchema, 
  type ScratchDb,
} from './mr-split-fixture'

const TIMEOUT = 120_000

// Each scenario is one real boot dying inside one migration file: `k` statements of file `fileIndex`
// ran (MariaDB DDL commits as it goes) but the file was never recorded.

const recordedCount = async (db: ScratchDb) => Number((await rows(db, 'SELECT COUNT(*) AS n FROM __drizzle_migrations'))[0]!.n)


describeIf('mr split migrations (db)', () => {
  test('a fresh database ends at the split schema and a second boot changes nothing', async () => {
    await withScratch('fresh', async (db) => {
      await applyMigrations(db)
      const tables = (await rows(db, "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()")).map((r) => String(r.name))
      for (const [from, to] of RENAMES) {
        // Migration 0052 creates the shared `vision_reviews` table, which has the old MR name again; it is not the renamed table.
        if (from !== 'vision_reviews') expect(tables).not.toContain(from)
        else expect((await rows(db, 'SHOW COLUMNS FROM vision_reviews')).map((r) => String(r.Field))).toContain('read_id')
        // Migration 0055 drops the renamed review table: the shared `vision_reviews` holds its records.
        if (to === 'mr_vision_reviews') expect(tables).not.toContain(to)
        else expect(tables).toContain(to)
      }
      expect(tables).toContain('mr_runs')

      const first = await dumpSchema(db)
      expect(await recordedCount(db)).toBe(allMigrations().length)
      await applyMigrations(db)
      expect(await dumpSchema(db)).toEqual(first)
      expect(await recordedCount(db)).toBe(allMigrations().length)
    })
  }, TIMEOUT)
})
