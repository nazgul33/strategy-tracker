import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib reverse threshold migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0036 adds the two threshold columns and creates ib_reverse_changes, and nothing else', async () => {
    const files = [...new Bun.Glob('0036_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0036_ib_reverse_threshold.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      [
        'CREATE TABLE `ib_reverse_changes` (',
        '\t`id` int AUTO_INCREMENT NOT NULL,',
        '\t`run_id` int NOT NULL,',
        '\t`cycle_id` int NOT NULL,',
        '\t`effective_on` date NOT NULL,',
        '\t`reverse_above_tenths` int,',
        '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `ib_reverse_changes_id` PRIMARY KEY(`id`),',
        '\tCONSTRAINT `ib_reverse_changes_cycle_day_unique` UNIQUE(`cycle_id`,`effective_on`)',
        ');',
      ].join('\n'),
      'ALTER TABLE `ib_cycles` ADD `reverse_above_tenths` int;',
      'ALTER TABLE `ib_runs` ADD `reverse_above_tenths` int;',
      'CREATE INDEX `ib_reverse_changes_run_idx` ON `ib_reverse_changes` (`run_id`);',
    ])
    expect(text).not.toMatch(/DROP|RENAME|UPDATE|DELETE/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[36]?.tag).toBe('0036_ib_reverse_threshold')
    expect(journal.entries[36]!.when).toBeGreaterThan(journal.entries[35]!.when)
  })
})
