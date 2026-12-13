import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('vision call invalid-count migration', () => {
  test('0053 adds the NOT NULL invalid count (default 0) to vision_calls and nothing else', async () => {
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
    const files = [...new Bun.Glob('0053_*.sql').scanSync({ cwd: dir })]
    expect(files).toHaveLength(1)
    const stmts = (await Bun.file(dir + files[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual(['ALTER TABLE `vision_calls` ADD `invalid` int DEFAULT 0 NOT NULL;'])
  })
})
