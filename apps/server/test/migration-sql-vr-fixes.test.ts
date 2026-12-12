import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

export const THE_BACKFILL = "INSERT IGNORE INTO vr_day_notices (run_id, day, kind) SELECT run_id, start_date, 'vr-cycle' FROM vr_cycles;"

const NOT_NULL = ['v_cents', 'band_min_cents', 'band_max_cents', 'open_pool_cents', 'buy_budget_cents'] as const

describe('VR fixes migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  async function statements() {
    const files = [...new Bun.Glob('0048_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toHaveLength(1)
    const text = await Bun.file(migrationsDir + files[0]).text()
    return { text, stmts: text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '') }
  }

  test('0048 widens the seven derived cycle money columns to bigint', async () => {
    const { stmts } = await statements()
    const modifies = stmts.filter((s) => s.startsWith('ALTER TABLE `vr_cycles` MODIFY COLUMN'))
    expect([...modifies].sort()).toEqual([
      ...NOT_NULL.map((c) => `ALTER TABLE \`vr_cycles\` MODIFY COLUMN \`${c}\` bigint NOT NULL;`),
      'ALTER TABLE `vr_cycles` MODIFY COLUMN `eval_cents` bigint;',
      'ALTER TABLE `vr_cycles` MODIFY COLUMN `pool_before_cents` bigint;',
    ].sort())
    expect(modifies).toHaveLength(7)
  })

  test('0048 creates vr_day_notices keyed by run, day and kind', async () => {
    const { stmts } = await statements()
    expect(stmts).toContain([
      'CREATE TABLE `vr_day_notices` (',
      '\t`run_id` int NOT NULL,',
      '\t`day` date NOT NULL,',
      '\t`kind` varchar(24) NOT NULL,',
      '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
      '\tCONSTRAINT `vr_day_notices_run_id_day_kind_pk` PRIMARY KEY(`run_id`,`day`,`kind`)',
      ');',
    ].join('\n'))
  })

  test('0048 creates vr_idempotency_keys keyed by run and key', async () => {
    const { stmts } = await statements()
    expect(stmts).toContain([
      'CREATE TABLE `vr_idempotency_keys` (',
      '\t`run_id` int NOT NULL,',
      '\t`idem_key` varchar(64) NOT NULL,',
      '\t`route` varchar(8) NOT NULL,',
      '\t`body_hash` char(64) NOT NULL,',
      '\t`entity_id` int NOT NULL,',
      '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
      '\tCONSTRAINT `vr_idempotency_keys_run_id_idem_key_pk` PRIMARY KEY(`run_id`,`idem_key`)',
      ');',
    ].join('\n'))
    expect(stmts).toContain('CREATE INDEX `vr_idempotency_keys_created_idx` ON `vr_idempotency_keys` (`created_at`);')
  })

  test('0048 ends with the hand-added backfill, which regenerating the migration would drop', async () => {
    const { text, stmts } = await statements()
    expect(stmts.at(-1)).toBe(THE_BACKFILL)
    expect(text).not.toMatch(/DROP|RENAME/i)
  })

  test('0048 sits after 0047 in the journal', async () => {
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[48]?.tag).toMatch(/^0048_/)
    expect(journal.entries[48]!.when).toBeGreaterThan(journal.entries[47]!.when)
  })
})
