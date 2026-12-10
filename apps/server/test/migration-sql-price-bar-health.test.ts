import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('price bar health migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0043 adds the four health columns to price_bar_tickers, and nothing else', async () => {
    const files = [...new Bun.Glob('0043_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0043_price_bar_health.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      'ALTER TABLE `price_bar_tickers` ADD `last_outcome` varchar(16);',
      'ALTER TABLE `price_bar_tickers` ADD `last_outcome_at` timestamp;',
      'ALTER TABLE `price_bar_tickers` ADD `fail_streak` int DEFAULT 0 NOT NULL;',
      'ALTER TABLE `price_bar_tickers` ADD `released_at` timestamp;',
    ])
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[43]?.tag).toBe('0043_price_bar_health')
    expect(journal.entries[43]!.when).toBeGreaterThan(journal.entries[42]!.when)
  })
})
