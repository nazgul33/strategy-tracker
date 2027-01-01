import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { applyMigrations } from '../src/db/client'
import { allMigrations, withScratch, rows, type ScratchDb } from './scratch-db-fixture'

const TIMEOUT = 120_000
// 0000 to 0061: the schema as production has it before the split events.
const BEFORE = 62

/** The driver's migrator over the first migrations only, recorded as a server start records them. */
async function migrateTo(db: ScratchDb, count: number) {
  const { dialect, session } = db as unknown as {
    dialect: { migrate(m: ReturnType<typeof allMigrations>, s: unknown, c: { migrationsFolder: string }): Promise<void> }; session: unknown
  }
  await dialect.migrate(allMigrations().slice(0, count), session, { migrationsFolder: '' })
}

const ASKED = '2027-02-10 14:00:00'
const ASKED_AT = Date.UTC(2027, 1, 10, 14) / 1000
const ANSWERED_AT = Date.UTC(2027, 1, 12, 15) / 1000

async function fill(db: ScratchDb) {
  const q = (text: string) => db.$client.query(text)
  const run = (id: number, ticker: string, status: string) =>
    q(`INSERT INTO strategy_runs (id, strategy_key, ticker, name, cost_ppm, status) VALUES (${id}, 'mean-reversion', '${ticker}', 'run ${id}', 0, '${status}')`)
  const ask = (runId: number, day = '2027-02-10') => q(`INSERT INTO run_split_asks (run_id, effective_on, asked_at) VALUES (${runId}, '${day}', '${ASKED}')`)
  const answer = (runId: number, day: string) => q(
    `INSERT INTO run_split_answers (run_id, ticker, effective_on, kind, shares_before, created_at) VALUES (${runId}, 'TQQQ', '${day}', 'none', 30, '2027-02-12 15:00:00')`)
  const calendar = (ticker: string, numerator: string, denominator: string) => q(
    `INSERT INTO split_calendar (ticker, effective_on, numerator, denominator, ratio_text, source) VALUES ('${ticker}', '2027-02-10', ${numerator}, ${denominator}, 'x', 'nasdaq')`)

  await run(1, 'AAA', 'active')
  await ask(1)
  await run(2, 'BBB', 'paused')
  await ask(2)
  await answer(2, '2027-02-12')
  await run(3, 'CCC', 'active')
  await ask(3)
  // Seven calendar days after the question: another split's answer.
  await answer(3, '2027-02-17')
  await run(4, 'DDD', 'closed')
  await ask(4)
  await run(5, ' eee', 'active')
  await ask(5)
  await q("INSERT INTO price_splits (ticker, effective_on, numerator, denominator, source) VALUES ('EEE', '2027-02-10', 2, 1, 'provider')")
  await calendar('EEE', '3', '1')
  await run(6, 'FFF', 'active')
  await ask(6)
  await calendar('FFF', '1', '10')
  await run(7, 'GGG', 'active')
  await ask(7)
  await calendar('GGG', 'NULL', 'NULL')
  await q(`INSERT INTO ib_day_plans (run_id, trade_date, part, orders_json, state_json, explain_json, engine_version, fixed_at)
    VALUES (1, '2027-02-10', 'limit', '[]', '{}', '[]', 6, 1000), (1, '2027-02-10', 'close', '[]', '{}', '[]', 6, 1000)`)
}

describeIf('the split event migration (db)', () => {
  let events: Record<string, unknown>[] = []
  let plans: Record<string, unknown>[] = []
  beforeAll(async () => {
    await withScratch(async (db) => {
      await migrateTo(db, BEFORE)
      await fill(db)
      await applyMigrations(db)
      events = await rows(db, `SELECT run_id, DATE_FORMAT(effective_on, '%Y-%m-%d') AS day, found, numerator, denominator, was, opened_at, asked_at, told_at,
        closed_at, closed_by, voided_json, orders_wait, had_fills FROM run_split_events ORDER BY run_id`)
      plans = await rows(db, 'SELECT part, voided FROM ib_day_plans ORDER BY part')
    })
  }, TIMEOUT)

  const of = (runId: number) => events.find((e) => Number(e.run_id) === runId)
  const OPEN = { day: '2027-02-10', opened_at: ASKED_AT, asked_at: ASKED_AT, told_at: null, closed_at: null, closed_by: null }

  test('an asked question becomes an open event with asked_at and no told_at', () => {
    expect(of(1)).toEqual({ run_id: 1, ...OPEN, found: 'due', numerator: null, denominator: null, was: 'active', voided_json: null, orders_wait: 0, had_fills: 0 })
  })

  test('an asked question with an answer two days later is a closed event', () => {
    expect(of(2)).toMatchObject({ was: 'paused', closed_by: 'answered', closed_at: ANSWERED_AT })
    expect(of(3)).toMatchObject(OPEN)
  })

  test('an asked question of a closed run becomes nothing', () => {
    expect(of(4)).toBeUndefined()
    expect(events).toHaveLength(6)
  })

  test('a recorded split gives the event its ratio, a calendar entry with no readable ratio none', () => {
    expect(of(5)).toMatchObject({ found: 'recorded', numerator: 2, denominator: 1 })
    expect(of(6)).toMatchObject({ found: 'due', numerator: 1, denominator: 10 })
    expect(of(7)).toMatchObject({ found: 'due', numerator: null, denominator: null })
  })

  test('old day plans are live parts', () => {
    expect(plans).toEqual([{ part: 'limit', voided: 0 }, { part: 'close', voided: 0 }])
  })
})
