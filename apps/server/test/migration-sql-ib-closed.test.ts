import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

export const THE_UPDATE = `UPDATE ib_runs i
JOIN strategy_runs s ON s.id = i.run_id AND s.status = 'closed'
JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = i.run_id
LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = i.run_id
LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = i.run_id
SET i.closed_on = GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start))
WHERE i.closed_on IS NULL;`

describe('ib closed run date migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0042 adds the nullable closed_on to ib_runs and backfills closed runs, and nothing else', async () => {
    const files = [...new Bun.Glob('0042_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0042_ib_closed_on.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    expect(text).toBe(`ALTER TABLE \`ib_runs\` ADD \`closed_on\` date;\n--> statement-breakpoint\n${THE_UPDATE}\n`)
    expect(text).not.toMatch(/DROP|RENAME/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[42]?.tag).toBe('0042_ib_closed_on')
    expect(journal.entries[42]!.when).toBeGreaterThan(journal.entries[41]!.when)
  })
})
