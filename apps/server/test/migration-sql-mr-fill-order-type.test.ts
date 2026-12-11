import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('mr fill order type migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0045 adds three nullable columns to mr_fills, and nothing else', async () => {
    const files = [...new Bun.Glob('0045_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0045_mr_fill_order_type.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      'ALTER TABLE `mr_fills` ADD `order_type` varchar(16);',
      'ALTER TABLE `mr_fills` ADD `order_price` bigint;',
      'ALTER TABLE `mr_fills` ADD `ordered_shares` int;',
    ])
  })
})
