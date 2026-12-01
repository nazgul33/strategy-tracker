import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('split calendar migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0031 creates split_calendar with its key and ticker index, adds asked_at to price_bar_tickers, and nothing else', async () => {
    const files = [...new Bun.Glob('0031_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0031_split_calendar.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      [
        'CREATE TABLE `split_calendar` (',
        '\t`id` int AUTO_INCREMENT NOT NULL,',
        '\t`ticker` varchar(16) NOT NULL,',
        '\t`effective_on` date NOT NULL,',
        '\t`numerator` int,',
        '\t`denominator` int,',
        '\t`ratio_text` varchar(32) NOT NULL,',
        "\t`source` enum('nasdaq') NOT NULL,",
        '\t`first_seen_at` timestamp NOT NULL DEFAULT (now()),',
        '\t`last_seen_at` timestamp NOT NULL DEFAULT (now()),',
        '\t`missed` int NOT NULL DEFAULT 0,',
        '\t`dismissed_at` timestamp,',
        '\t`ask_after` date,',
        '\t`acknowledged_at` timestamp,',
        '\t`announced_at` timestamp,',
        '\t`gone_told_at` timestamp,',
        '\t`asked_at` timestamp,',
        '\tCONSTRAINT `split_calendar_id` PRIMARY KEY(`id`),',
        '\tCONSTRAINT `split_calendar_source_ticker_day_idx` UNIQUE(`source`,`ticker`,`effective_on`)',
        ');',
      ].join('\n'),
      'ALTER TABLE `price_bar_tickers` ADD `asked_at` timestamp;',
      'CREATE INDEX `split_calendar_ticker_idx` ON `split_calendar` (`ticker`);',
    ])
    expect(text).not.toMatch(/DROP|RENAME/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[31]?.tag).toBe('0031_split_calendar')
    expect(journal.entries[31]!.when).toBeGreaterThan(journal.entries[30]!.when)
    expect(journal.entries[30]!.when).toBe(1796125541759)
  })
})
