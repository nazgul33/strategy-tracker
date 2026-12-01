import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib vision review migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0026 creates ib_vision_reviews and adds the six detected columns to ib_pending_fills, and nothing else', async () => {
    const files = [...new Bun.Glob('0026_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0026_ib_vision_reviews.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toHaveLength(8)
    expect(stmts[0]).toBe([
      'CREATE TABLE `ib_vision_reviews` (',
      '\t`id` int AUTO_INCREMENT NOT NULL,',
      '\t`run_id` int NOT NULL,',
      '\t`capture_id` int NOT NULL,',
      '\t`pending_fill_id` int NOT NULL,',
      '\t`ticker` varchar(16) NOT NULL,',
      "\t`outcome` enum('confirmed','rejected') NOT NULL,",
      '\t`detected_side` varchar(8),',
      '\t`detected_shares` int,',
      '\t`detected_price` bigint,',
      '\t`detected_filled_on` date,',
      '\t`detected_fee` int,',
      '\t`final_side` varchar(8),',
      '\t`final_shares` int,',
      '\t`final_price` bigint,',
      '\t`final_filled_on` date,',
      '\t`final_fee` int,',
      '\t`edited` boolean NOT NULL,',
      '\t`fee_overridden` boolean NOT NULL,',
      '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
      '\tCONSTRAINT `ib_vision_reviews_id` PRIMARY KEY(`id`),',
      '\tCONSTRAINT `ib_vision_reviews_pending_fill_unique` UNIQUE(`pending_fill_id`)',
      ');',
    ].join('\n'))
    expect(text.match(/CREATE TABLE/g)).toHaveLength(1)
    expect(stmts.slice(1)).toEqual([
      'ALTER TABLE `ib_pending_fills` ADD `detected_side` varchar(8);',
      'ALTER TABLE `ib_pending_fills` ADD `detected_shares` int;',
      'ALTER TABLE `ib_pending_fills` ADD `detected_price` bigint;',
      'ALTER TABLE `ib_pending_fills` ADD `detected_fee` int;',
      'ALTER TABLE `ib_pending_fills` ADD `detected_filled_on` date;',
      'ALTER TABLE `ib_pending_fills` ADD `detected_at` timestamp;',
      'CREATE INDEX `ib_vision_reviews_capture_idx` ON `ib_vision_reviews` (`capture_id`);',
    ])
    expect(text).not.toMatch(/DROP|RENAME/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[26]?.tag).toBe('0026_ib_vision_reviews')
    expect(journal.entries[26]!.when).toBeGreaterThan(journal.entries[25]!.when)
    expect(journal.entries[25]!.when).toBe(1796061408497)
  })
})
