import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib day notice price migration', () => {
  test('0059 adds the nullable price to ib_day_notices and nothing else', async () => {
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
    const files = [...new Bun.Glob('0059_*.sql').scanSync({ cwd: dir })]
    expect(files).toEqual(['0059_ib_day_notice_price.sql'])
    const stmts = (await Bun.file(dir + files[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual(['ALTER TABLE `ib_day_notices` ADD `price` bigint;'])
  })
})
