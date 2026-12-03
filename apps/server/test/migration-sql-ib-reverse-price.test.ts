import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib reverse price trigger migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0037 adds reverse_on_price to ib_runs, ib_cycles and ib_reverse_changes, and nothing else', async () => {
    const files = [...new Bun.Glob('0037_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0037_ib_reverse_price.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      'ALTER TABLE `ib_cycles` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;',
      'ALTER TABLE `ib_reverse_changes` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;',
      'ALTER TABLE `ib_runs` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;',
    ])
    expect(text).not.toMatch(/DROP|RENAME|UPDATE|DELETE/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[37]?.tag).toBe('0037_ib_reverse_price')
    expect(journal.entries[37]!.when).toBeGreaterThan(journal.entries[36]!.when)
  })
})
