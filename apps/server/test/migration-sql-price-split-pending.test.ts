import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('price split pending migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0040 is the generated CREATE TABLE of price_split_pending, pinned whole', async () => {
    const files = [...new Bun.Glob('0040_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0040_price_split_pending.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    expect(text).toBe([
      'CREATE TABLE `price_split_pending` (',
      '\t`ticker` varchar(16) NOT NULL,',
      '\t`effective_on` date NOT NULL,',
      '\t`numerator` int NOT NULL,',
      '\t`denominator` int NOT NULL,',
      '\t`quiet` boolean NOT NULL,',
      '\t`first_seen_at` timestamp NOT NULL DEFAULT (now()),',
      '\t`last_tried_at` timestamp NOT NULL DEFAULT (now()),',
      '\tCONSTRAINT `price_split_pending_ticker_effective_on_pk` PRIMARY KEY(`ticker`,`effective_on`)',
      ');',
      '',
    ].join('\n'))
    expect(text).not.toMatch(/DROP|RENAME|DELETE|UPDATE|ALTER/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[40]?.tag).toBe('0040_price_split_pending')
    expect(journal.entries[40]!.when).toBeGreaterThan(journal.entries[39]!.when)
  })
})
