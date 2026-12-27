import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'


describe('mr split migrations', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
  const NEW_TAGS = ['0013_mr_rename_tables', '0014_mr_runs', '0015_strategy_runs_trim']


  test('journal timestamps strictly increase', async () => {
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    journal.entries.forEach((e, i) => {
      if (i > 0) expect(e.when).toBeGreaterThan(journal.entries[i - 1]!.when)
    })
    expect(journal.entries.slice(13, 16).map((e) => e.tag)).toEqual(NEW_TAGS)
  })
})
