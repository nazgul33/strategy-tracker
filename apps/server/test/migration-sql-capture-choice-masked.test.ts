import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('parked photo masked-flag migration', () => {
  test('0054 adds the nullable masked flag and the arrival hash to capture_choices and nothing else', async () => {
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
    const files = [...new Bun.Glob('0054_*.sql').scanSync({ cwd: dir })]
    expect(files).toHaveLength(1)
    const stmts = (await Bun.file(dir + files[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual(['ALTER TABLE `capture_choices` ADD `masked` boolean;', 'ALTER TABLE `capture_choices` ADD `image_hash` varchar(128);'])
  })
})
