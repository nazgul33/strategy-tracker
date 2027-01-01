import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('migration journal', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('journal timestamps strictly increase', async () => {
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    journal.entries.forEach((e, i) => {
      if (i > 0) expect(e.when).toBeGreaterThan(journal.entries[i - 1]!.when)
    })
  })
})

// 0062: two statements written by hand, which a regeneration of the migration drops.
describe('0062, the split events', () => {
  const file = fileURLToPath(new URL('../db/migrations/0062_split_events.sql', import.meta.url))
  const statements = async () => (await Bun.file(file).text()).split('--> statement-breakpoint').map((s) => s.trim())

  test('the events are filled from the questions asked, then closed by an answer within six days', async () => {
    const all = await statements()
    const insert = all.findIndex((s) => s.startsWith('INSERT INTO `run_split_events`'))
    const close = all.findIndex((s) => s.startsWith('UPDATE `run_split_events`'))
    expect(all[insert]).toContain('FROM `run_split_asks`')
    expect(all[insert]).toContain("r.`status` <> 'closed'")
    expect(all[close]).toContain('ABS(DATEDIFF(a.`effective_on`, q.`effective_on`)) <= 6')
    expect(close).toBeGreaterThan(insert)
    expect(insert).toBeGreaterThan(all.findIndex((s) => s.startsWith('CREATE TABLE `run_split_events`')))
  })

  // No foreign key of ib_day_plans needs an index on run_id, so the generated drop and add run in this order.
  test('the day plan index is dropped, and added again over `voided` after the column', async () => {
    const all = await statements()
    const at = (start: string) => all.findIndex((s) => s.startsWith(start))
    const drop = at('ALTER TABLE `ib_day_plans` DROP INDEX `ib_day_plans_day_part_unique`')
    const column = at('ALTER TABLE `ib_day_plans` ADD `voided`')
    const add = at('ALTER TABLE `ib_day_plans` ADD CONSTRAINT `ib_day_plans_day_part_unique` UNIQUE(`run_id`,`trade_date`,`part`,`voided`)')
    expect(drop).toBeGreaterThanOrEqual(0)
    expect(column).toBeGreaterThan(drop)
    expect(add).toBeGreaterThan(column)
  })
})

