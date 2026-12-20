import { describe, test, expect } from 'bun:test'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
const files = () => readdirSync(dir).filter((f) => /^\d{4}_broker_fill_source\.sql$/.test(f))
const statements = async () =>
  (await Bun.file(dir + files()[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')

describe('broker fill id migration', () => {
  test('exactly one migration is named broker_fill_source', () => {
    expect(files()).toHaveLength(1)
  })

  test('the broker_fill_source migration is the generated SQL, pinned whole', async () => {
    expect(await statements()).toEqual([
      "ALTER TABLE `mr_fills` MODIFY COLUMN `source` enum('capture','manual','seed','broker') NOT NULL;",
      "ALTER TABLE `vr_fills` MODIFY COLUMN `source` enum('manual','capture','broker') NOT NULL;",
      'ALTER TABLE `vr_pending_fills` MODIFY COLUMN `capture_id` int;',
      "ALTER TABLE `ib_fills` MODIFY COLUMN `source` enum('manual','capture','assumed','broker') NOT NULL;",
      'ALTER TABLE `ib_pending_fills` MODIFY COLUMN `capture_id` int;',
      'ALTER TABLE `mr_fills` ADD `broker_fill_id` int;',
      'ALTER TABLE `mr_pending_fills` ADD `broker_fill_id` int;',
      'ALTER TABLE `vr_fills` ADD `broker_fill_id` int;',
      'ALTER TABLE `vr_pending_fills` ADD `broker_fill_id` int;',
      'ALTER TABLE `ib_fills` ADD `broker_fill_id` int;',
      'ALTER TABLE `ib_pending_fills` ADD `broker_fill_id` int;',
      'ALTER TABLE `mr_fills` ADD CONSTRAINT `mr_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);',
      'ALTER TABLE `mr_pending_fills` ADD CONSTRAINT `mr_pending_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);',
      'ALTER TABLE `vr_fills` ADD CONSTRAINT `vr_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);',
      'ALTER TABLE `vr_pending_fills` ADD CONSTRAINT `vr_pending_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);',
      'ALTER TABLE `ib_fills` ADD CONSTRAINT `ib_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);',
      'ALTER TABLE `ib_pending_fills` ADD CONSTRAINT `ib_pending_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);',
      'ALTER TABLE `mr_pending_fills` ADD CONSTRAINT `mr_pending_fills_one_source` CHECK (capture_id IS NULL OR broker_fill_id IS NULL);',
      'ALTER TABLE `vr_pending_fills` ADD CONSTRAINT `vr_pending_fills_one_source` CHECK ((capture_id IS NULL) <> (broker_fill_id IS NULL));',
      'ALTER TABLE `ib_pending_fills` ADD CONSTRAINT `ib_pending_fills_one_source` CHECK ((capture_id IS NULL) <> (broker_fill_id IS NULL));',
    ])
  })

  test('each one-source check comes after its table gains broker_fill_id', async () => {
    const stmts = await statements()
    for (const t of ['mr_pending_fills', 'vr_pending_fills', 'ib_pending_fills']) {
      const add = stmts.findIndex((s) => s.startsWith(`ALTER TABLE \`${t}\` ADD \`broker_fill_id\``))
      const check = stmts.findIndex((s) => s.startsWith(`ALTER TABLE \`${t}\` ADD CONSTRAINT \`${t}_one_source\` CHECK`))
      expect(add).toBeGreaterThanOrEqual(0)
      expect(check).toBeGreaterThan(add)
    }
  })
})
