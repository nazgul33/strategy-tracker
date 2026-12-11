import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib reference source migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0046 narrows ib_reference_prices.source to premarket, and nothing else', async () => {
    const files = [...new Bun.Glob('0046_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toHaveLength(1)
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual(["ALTER TABLE `ib_reference_prices` MODIFY COLUMN `source` enum('premarket') NOT NULL;"])
  })
})
