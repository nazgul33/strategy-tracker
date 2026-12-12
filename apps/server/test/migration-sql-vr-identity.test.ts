import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

const THE_COLLATION = 'ALTER TABLE `vr_idempotency_keys` MODIFY COLUMN `idem_key` varchar(64) COLLATE ascii_bin NOT NULL;'

describe('VR identity migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  async function statements() {
    const files = [...new Bun.Glob('0049_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toHaveLength(1)
    const text = await Bun.file(migrationsDir + files[0]).text()
    return { text, stmts: text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '') }
  }

  test('0049 adds the three identity columns to vr_fills and vr_pending_fills, all nullable', async () => {
    const { stmts } = await statements()
    for (const table of ['vr_fills', 'vr_pending_fills']) {
      expect(stmts).toContain(`ALTER TABLE \`${table}\` ADD \`order_type\` varchar(32);`)
      expect(stmts).toContain(`ALTER TABLE \`${table}\` ADD \`ordered_shares\` int;`)
      expect(stmts).toContain(`ALTER TABLE \`${table}\` ADD \`order_time\` char(8);`)
    }
  })

  test('0049 creates vr_capture_shown with its two indexes', async () => {
    const { stmts } = await statements()
    expect(stmts).toContain([
      'CREATE TABLE `vr_capture_shown` (',
      '\t`id` int AUTO_INCREMENT NOT NULL,',
      '\t`capture_id` int NOT NULL,',
      '\t`run_id` int NOT NULL,',
      '\t`filled_on` date NOT NULL,',
      '\t`side` varchar(8) NOT NULL,',
      '\t`fill_id` int,',
      '\t`pending_id` int,',
      '\t`updates` boolean NOT NULL DEFAULT false,',
      '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
      '\tCONSTRAINT `vr_capture_shown_id` PRIMARY KEY(`id`)',
      ');',
    ].join('\n'))
    expect(stmts).toContain('CREATE INDEX `vr_capture_shown_run_day_side_idx` ON `vr_capture_shown` (`run_id`,`filled_on`,`side`);')
    expect(stmts).toContain('CREATE INDEX `vr_capture_shown_capture_idx` ON `vr_capture_shown` (`capture_id`);')
  })

  test('0049 makes the idempotency key case-sensitive with a hand-written statement, which regenerating the migration would drop', async () => {
    const { text, stmts } = await statements()
    expect(stmts).toHaveLength(10)
    expect(stmts).toContain(THE_COLLATION)
    expect(stmts.at(-1)).toBe(THE_COLLATION)
    expect(text).not.toMatch(/DROP|RENAME/i)
  })

  test('0049 sits after 0048 in the journal', async () => {
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[49]?.tag).toMatch(/^0049_/)
    expect(journal.entries[49]!.when).toBeGreaterThan(journal.entries[48]!.when)
  })
})
