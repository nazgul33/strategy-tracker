import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('price bars migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0027 creates price_bar_tickers and price_bars with the day index, and nothing else', async () => {
    const files = [...new Bun.Glob('0027_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0027_price_bars.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      [
        'CREATE TABLE `price_bar_tickers` (',
        '\t`ticker` varchar(16) NOT NULL,',
        "\t`source` enum('run','owner') NOT NULL,",
        '\t`backfilled_30m_at` timestamp,',
        '\t`backfilled_1h_at` timestamp,',
        '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `price_bar_tickers_ticker` PRIMARY KEY(`ticker`)',
        ');',
      ].join('\n'),
      [
        'CREATE TABLE `price_bars` (',
        '\t`ticker` varchar(16) NOT NULL,',
        "\t`bar_size` enum('30m','1h') NOT NULL,",
        '\t`start_at` bigint NOT NULL,',
        '\t`trade_date` date NOT NULL,',
        "\t`session` enum('pre','regular','post') NOT NULL,",
        '\t`open` bigint NOT NULL,',
        '\t`high` bigint NOT NULL,',
        '\t`low` bigint NOT NULL,',
        '\t`close` bigint NOT NULL,',
        '\t`volume` bigint NOT NULL,',
        '\t`fetched_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `price_bars_ticker_bar_size_start_at_pk` PRIMARY KEY(`ticker`,`bar_size`,`start_at`)',
        ');',
      ].join('\n'),
      'CREATE INDEX `price_bars_ticker_day_idx` ON `price_bars` (`ticker`,`bar_size`,`trade_date`);',
    ])
    expect(text).not.toMatch(/DROP|RENAME|ALTER/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[27]?.tag).toBe('0027_price_bars')
    expect(journal.entries[27]!.when).toBeGreaterThan(journal.entries[26]!.when)
    expect(journal.entries[26]!.when).toBe(1796096257250)
  })

  test('0028 adds held_at to price_bar_tickers, and nothing else', async () => {
    const files = [...new Bun.Glob('0028_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0028_price_bar_holds.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual(['ALTER TABLE `price_bar_tickers` ADD `held_at` timestamp;'])
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[28]?.tag).toBe('0028_price_bar_holds')
    expect(journal.entries[28]!.when).toBeGreaterThan(journal.entries[27]!.when)
    expect(journal.entries[27]!.when).toBe(1796102194027)
  })

  test('0029 adds the three evidence columns of a hold to price_bar_tickers, and nothing else', async () => {
    const files = [...new Bun.Glob('0029_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0029_price_bar_hold_evidence.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      'ALTER TABLE `price_bar_tickers` ADD `held_compared` int;',
      'ALTER TABLE `price_bar_tickers` ADD `held_differed` int;',
      'ALTER TABLE `price_bar_tickers` ADD `held_factor_ppm` bigint;',
    ])
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[29]?.tag).toBe('0029_price_bar_hold_evidence')
    expect(journal.entries[29]!.when).toBeGreaterThan(journal.entries[28]!.when)
    expect(journal.entries[28]!.when).toBe(1796107649172)
  })

  test('0030 adds held_through and restarted_on, both nullable dates, to price_bar_tickers, and nothing else', async () => {
    const files = [...new Bun.Glob('0030_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0030_price_bar_hold_scope.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      'ALTER TABLE `price_bar_tickers` ADD `held_through` date;',
      'ALTER TABLE `price_bar_tickers` ADD `restarted_on` date;',
    ])
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[30]?.tag).toBe('0030_price_bar_hold_scope')
    expect(journal.entries[30]!.when).toBeGreaterThan(journal.entries[29]!.when)
    expect(journal.entries[29]!.when).toBe(1796120659685)
  })

  test('0034 adds the sim source and the three use dates, and nothing else', async () => {
    const files = [...new Bun.Glob('0034_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0034_price_bar_use.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      "ALTER TABLE `price_bar_tickers` MODIFY COLUMN `source` enum('run','owner','sim') NOT NULL;",
      'ALTER TABLE `price_bar_tickers` ADD `sim_used_on` date;',
      'ALTER TABLE `price_bar_tickers` ADD `used_on` date;',
      'ALTER TABLE `price_bar_tickers` ADD `removal_told_on` date;',
    ])
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[34]?.tag).toBe('0034_price_bar_use')
    expect(journal.entries[34]!.when).toBeGreaterThan(journal.entries[33]!.when)
  })
})
