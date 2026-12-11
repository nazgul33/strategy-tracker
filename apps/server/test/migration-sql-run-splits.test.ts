import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('run split answers migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0044 creates run_split_answers and run_split_asks, and nothing else', async () => {
    const files = [...new Bun.Glob('0044_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0044_run_split_answers.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      [
        'CREATE TABLE `run_split_answers` (',
        '\t`id` int AUTO_INCREMENT NOT NULL,',
        '\t`run_id` int NOT NULL,',
        '\t`ticker` varchar(16) NOT NULL,',
        '\t`effective_on` date NOT NULL,',
        '\t`numerator` int NOT NULL,',
        '\t`denominator` int NOT NULL,',
        "\t`kind` enum('confirmed','edited','none','auto') NOT NULL,",
        '\t`shares_after` int,',
        '\t`cash_in_lieu_cents` bigint NOT NULL DEFAULT 0,',
        '\t`shares_before` int NOT NULL,',
        '\t`state_before` mediumtext,',
        '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `run_split_answers_id` PRIMARY KEY(`id`),',
        '\tCONSTRAINT `run_split_answers_run_day_idx` UNIQUE(`run_id`,`effective_on`)',
        ');',
      ].join('\n'),
      [
        'CREATE TABLE `run_split_asks` (',
        '\t`run_id` int NOT NULL,',
        '\t`effective_on` date NOT NULL,',
        '\t`asked_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `run_split_asks_run_id_effective_on_pk` PRIMARY KEY(`run_id`,`effective_on`)',
        ');',
      ].join('\n'),
    ])
    expect(text).not.toMatch(/DROP|RENAME|ALTER/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[44]?.tag).toBe('0044_run_split_answers')
    expect(journal.entries[44]!.when).toBeGreaterThan(journal.entries[43]!.when)
  })
})
