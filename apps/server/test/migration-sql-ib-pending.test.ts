import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib pending fills migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0025 creates ib_pending_fills and adds ib to the answers of capture_choices, and nothing else', async () => {
    const files = [...new Bun.Glob('0025_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0025_ib_pending_fills.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toHaveLength(4)
    expect(stmts[0]).toStartWith('CREATE TABLE `ib_pending_fills`')
    expect(stmts[0]).toContain("`status` enum('pending','confirmed','rejected') NOT NULL DEFAULT 'pending'")
    expect(stmts[0]).toContain('`capture_id` int NOT NULL')
    expect(stmts[0]).toContain('`order_price` bigint')
    expect(text.match(/CREATE TABLE/g)).toHaveLength(1)
    expect(stmts.slice(1).sort()).toEqual([
      "ALTER TABLE `capture_choices` MODIFY COLUMN `answer` enum('mr','vr','ib','cancel','pinned');",
      'CREATE INDEX `ib_pending_fills_capture_idx` ON `ib_pending_fills` (`capture_id`);',
      'CREATE INDEX `ib_pending_fills_run_status_idx` ON `ib_pending_fills` (`run_id`,`status`);',
    ])
    expect(text).not.toMatch(/DROP|RENAME/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[25]?.tag).toBe('0025_ib_pending_fills')
    expect(journal.entries[25]!.when).toBeGreaterThan(journal.entries[24]!.when)
    expect(journal.entries[24]!.when).toBe(1796010544193)
  })
})
