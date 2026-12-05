import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib splits migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0039 is the generated ALTERs of ib_day_notices, price_splits and ib_holds, pinned whole', async () => {
    const files = [...new Bun.Glob('0039_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0039_ib_splits.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    expect(text).toBe([
      "ALTER TABLE `ib_day_notices` MODIFY COLUMN `kind` enum('take-profit','settle-waiting','split-fraction') NOT NULL;--> statement-breakpoint",
      'ALTER TABLE `price_splits` ADD `kept_apart` boolean DEFAULT false NOT NULL;--> statement-breakpoint',
      "ALTER TABLE `ib_holds` ADD `split_trigger` enum('closes','missing','premarket');--> statement-breakpoint",
      'ALTER TABLE `ib_holds` ADD `price_before` bigint;--> statement-breakpoint',
      'ALTER TABLE `ib_holds` ADD `price_after` bigint;',
    ].join('\n'))
    expect(text).not.toMatch(/DROP|RENAME|DELETE|UPDATE/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[39]?.tag).toBe('0039_ib_splits')
    expect(journal.entries[39]!.when).toBeGreaterThan(journal.entries[38]!.when)
  })
})
