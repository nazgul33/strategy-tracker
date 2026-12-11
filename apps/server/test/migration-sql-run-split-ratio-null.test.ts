import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('run split answers nullable ratio migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0047 makes the ratio of run_split_answers nullable, and nothing else', async () => {
    const files = [...new Bun.Glob('0047_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0047_run_split_answers_ratio_null.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      'ALTER TABLE `run_split_answers` MODIFY COLUMN `numerator` int;',
      'ALTER TABLE `run_split_answers` MODIFY COLUMN `denominator` int;',
    ])
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[47]?.tag).toBe('0047_run_split_answers_ratio_null')
    expect(journal.entries[47]!.when).toBeGreaterThan(journal.entries[46]!.when)
  })
})
