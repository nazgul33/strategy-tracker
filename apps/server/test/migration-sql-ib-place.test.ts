import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib fill place migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0032 adds day_part to ib_fills, every existing fill at the close, and nothing else', async () => {
    const files = [...new Bun.Glob('0032_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0032_ib_fill_place.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      "ALTER TABLE `ib_fills` ADD `day_part` enum('before-close','close','after-close') DEFAULT 'close' NOT NULL;",
    ])
    expect(text).not.toMatch(/DROP|RENAME/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[32]?.tag).toBe('0032_ib_fill_place')
    expect(journal.entries[32]!.when).toBeGreaterThan(journal.entries[31]!.when)
    expect(journal.entries[31]!.when).toBe(1796144919625)
  })
})
