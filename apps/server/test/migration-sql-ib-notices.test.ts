import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib day notices migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0033 creates ib_day_notices with its key, and nothing else', async () => {
    const files = [...new Bun.Glob('0033_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0033_ib_day_notices.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      [
        'CREATE TABLE `ib_day_notices` (',
        '\t`run_id` int NOT NULL,',
        '\t`trade_date` date NOT NULL,',
        "\t`kind` enum('take-profit','settle-waiting') NOT NULL,",
        '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `ib_day_notices_run_id_trade_date_kind_pk` PRIMARY KEY(`run_id`,`trade_date`,`kind`)',
        ');',
      ].join('\n'),
    ])
    expect(text).not.toMatch(/DROP|RENAME/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[33]?.tag).toBe('0033_ib_day_notices')
    expect(journal.entries[33]!.when).toBeGreaterThan(journal.entries[32]!.when)
    expect(journal.entries[32]!.when).toBe(1796164477627)
  })
})
