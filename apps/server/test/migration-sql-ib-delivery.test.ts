import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib day log delivery migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0041 adds the nullable delivery column to ib_day_logs, and nothing else', async () => {
    const files = [...new Bun.Glob('0041_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0041_ib_day_log_delivery.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual(["ALTER TABLE `ib_day_logs` ADD `delivery` enum('pending','telegram','web','none');"])
    expect(text).not.toMatch(/DROP|RENAME/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[41]?.tag).toBe('0041_ib_day_log_delivery')
    expect(journal.entries[41]!.when).toBeGreaterThan(journal.entries[40]!.when)
  })
})
