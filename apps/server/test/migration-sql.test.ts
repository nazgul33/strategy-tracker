import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('migration journal', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('journal timestamps strictly increase', async () => {
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    journal.entries.forEach((e, i) => {
      if (i > 0) expect(e.when).toBeGreaterThan(journal.entries[i - 1]!.when)
    })
  })
})
