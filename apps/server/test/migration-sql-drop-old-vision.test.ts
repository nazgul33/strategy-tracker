import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

const MR = ['detected_side', 'detected_shares', 'detected_price', 'detected_filled_on', 'detected_fee', 'detected_order_type', 'detected_order_price', 'detected_ordered_shares', 'detected_order_time', 'detected_at', 'fee_override']
const IB = ['detected_side', 'detected_shares', 'detected_price', 'detected_fee', 'detected_filled_on', 'detected_at']

describe('old per-strategy read columns and review tables migration', () => {
  test('0055 drops the two review tables and the read columns of the two waiting-row tables, and nothing else', async () => {
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
    const files = [...new Bun.Glob('0055_*.sql').scanSync({ cwd: dir })]
    expect(files).toEqual(['0055_drop_old_vision_columns.sql'])
    const stmts = (await Bun.file(dir + files[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      'DROP TABLE `mr_vision_reviews`;',
      'DROP TABLE `ib_vision_reviews`;',
      ...MR.map((c) => `ALTER TABLE \`mr_pending_fills\` DROP COLUMN \`${c}\`;`),
      ...IB.map((c) => `ALTER TABLE \`ib_pending_fills\` DROP COLUMN \`${c}\`;`),
    ])
    const journal = (await Bun.file(`${dir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[55]?.tag).toBe('0055_drop_old_vision_columns')
    expect(journal.entries[55]!.when).toBeGreaterThan(journal.entries[54]!.when)
  })
})
