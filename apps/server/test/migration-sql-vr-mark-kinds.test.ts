import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('VR mark kinds migration', () => {
  test('0051 adds the four nullable mark columns to vr_pending_fills and nothing else', async () => {
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
    const files = [...new Bun.Glob('0051_*.sql').scanSync({ cwd: dir })]
    expect(files).toHaveLength(1)
    const stmts = (await Bun.file(dir + files[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      'ALTER TABLE `vr_pending_fills` ADD `dup_kind` varchar(12);',
      'ALTER TABLE `vr_pending_fills` ADD `dup_on` date;',
      'ALTER TABLE `vr_pending_fills` ADD `dup_shares` int;',
      'ALTER TABLE `vr_pending_fills` ADD `dup_order_price` bigint;',
    ])
  })
})
