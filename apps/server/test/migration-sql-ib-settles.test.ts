import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib settles migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0038 starts with the UPDATE of fill and capture marks, then the generated statements, pinned whole', async () => {
    const files = [...new Bun.Glob('0038_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0038_ib_settles.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    expect(text).toBe([
      "UPDATE `ib_settled_days` SET `how` = 'manual' WHERE `how` IN ('fill','capture');--> statement-breakpoint",
      'CREATE TABLE `ib_settles` (',
      '\t`id` int AUTO_INCREMENT NOT NULL,',
      '\t`run_id` int NOT NULL,',
      '\t`cycle_id` int NOT NULL,',
      "\t`how` enum('assumed','manual','close') NOT NULL,",
      '\t`ended_cycle` boolean NOT NULL,',
      '\t`fill_high_id` int NOT NULL,',
      '\t`correction_high_id` int NOT NULL,',
      '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
      '\tCONSTRAINT `ib_settles_id` PRIMARY KEY(`id`)',
      ');',
      '--> statement-breakpoint',
      "ALTER TABLE `ib_settled_days` MODIFY COLUMN `how` enum('assumed','manual') NOT NULL;--> statement-breakpoint",
      'ALTER TABLE `ib_fills` ADD `settle_id` int;--> statement-breakpoint',
      'ALTER TABLE `ib_pending_fills` ADD `order_kind` varchar(16);--> statement-breakpoint',
      'ALTER TABLE `ib_settled_days` ADD `settle_id` int;--> statement-breakpoint',
      'CREATE INDEX `ib_settles_run_idx` ON `ib_settles` (`run_id`);',
    ].join('\n'))
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts[0]).toStartWith('UPDATE ')
    expect(text.match(/UPDATE/gi)).toHaveLength(1)
    expect(text).not.toMatch(/DROP|RENAME|DELETE/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[38]?.tag).toBe('0038_ib_settles')
    expect(journal.entries[38]!.when).toBeGreaterThan(journal.entries[37]!.when)
  })
})
