import { test, expect, beforeAll } from 'bun:test'
import { emptyState } from '@st/core'
import { describeIf } from './db-gate'
import { applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { nyNowOf } from '../src/domain/ib/order-day'
import { serializeState } from '../src/domain/mr/state-json'
import { todayEt } from '../src/domain/ny-time'
import { openSplitEvents } from '../src/wire/split-events'
import { ensureSplitPause } from '../src/wire/split-pause-from'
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

// The start day of the split pause, a week after the splits the database already holds.
const START = '2027-02-16'
const STARTED = new Date('2027-02-16T12:30:00Z')
const SPLIT_ON = '2027-02-10'

/** As production has it: `splitHoldFrom` stored, no `splitPauseFrom`, and four runs that met a split of 2027-02-10 in four ways. */
async function fillFirstStart(db: ScratchDb) {
  const q = (text: string) => db.$client.query(text)
  const run = (id: number, ticker: string, status: string, strategy = 'mean-reversion') => q(
    `INSERT INTO strategy_runs (id, strategy_key, ticker, name, cost_ppm, status, created_at)
     VALUES (${id}, '${strategy}', '${ticker}', 'run ${id}', 0, '${status}', '2027-01-04 15:00:00')`)
  const recorded = (ticker: string) => q(
    `INSERT INTO price_splits (ticker, effective_on, numerator, denominator, source) VALUES ('${ticker}', '${SPLIT_ON}', 2, 1, 'provider')`)
  const ib = async (id: number, hold: 'NULL' | "'split-suspected'") => {
    await q(`INSERT INTO ib_runs (run_id, splits, pool_cents, volatility_ppm, take_profit_ppm, take_profit_type, hold_reason)
             VALUES (${id}, 20, 1000000, 150000, 150000, 'normal', ${hold})`)
    await q(`INSERT INTO ib_cycles (run_id, seq, start_date, pool_cents, surplus_cents, splits, volatility_ppm, cost_ppm)
             VALUES (${id}, 1, '2027-01-04', 1000000, 0, 20, 150000, 0)`)
  }
  await q("INSERT INTO settings (`key`, value) VALUES ('splitHoldFrom', '2027-01-01')")

  // 1: an MR run whose question was asked and not answered.
  await run(1, 'MRA', 'active')
  const held = emptyState(10)
  held.buckets[0] = { index: 0, state: 'held', shares: 30, buyPrice: 1_000_000n, buyFeeCents: 0, filledOn: '2027-01-05' }
  await q(`INSERT INTO mr_runs (run_id, pool_cents, state_json) VALUES (1, 1000000, '${serializeState(held)}')`)
  await recorded('MRA')
  await q(`INSERT INTO run_split_asks (run_id, effective_on, asked_at) VALUES (1, '${SPLIT_ON}', '${ASKED}')`)

  // 2: a VR run with a split nobody asked about or answered.
  await run(2, 'VRU', 'active', 'value-rebalancing')
  await q(`INSERT INTO vr_runs (run_id, g, formula, band_ppm, spend_limit_ppm, initial_v_cents) VALUES (2, 10, 'basic', 150000, 500000, 500000)`)
  await q(`INSERT INTO vr_fills (run_id, side, shares, price, fee, filled_on, source) VALUES (2, 'buy', 30, 1000000, 0, '2027-01-05', 'manual')`)
  await recorded('VRU')

  // 3: an IB run held for a suspected split.
  await run(3, 'IBH', 'paused', 'infinite-buying')
  await ib(3, "'split-suspected'")
  await q(`INSERT INTO ib_holds (run_id, from_date, reason, split_trigger, price_before, price_after)
           VALUES (3, '${SPLIT_ON}', 'split-suspected', 'premarket', 1201000, 604000)`)

  // 4: an active IB run with a split from before the start day.
  await run(4, 'IBO', 'active', 'infinite-buying')
  await ib(4, 'NULL')
  await recorded('IBO')
}

describeIf('the first start with the split pause, from the old schema (db)', () => {
  const told: [number, string][] = []
  type Seen = { status: string; pauseCause: string | null; events: [string, string, string | null][] }
  let first: Record<number, Seen> = {}
  let resumed: Seen
  let openHolds: unknown[] = []

  beforeAll(async () => {
    await withScratch(async (db) => {
      await migrateTo(db, BEFORE)
      await fillFirstStart(db)
      await applyMigrations(db)
      const repos = getRepos(db)
      const deps = {
        repos, allowedChatIds: ['c1'], lang: 'en' as const, today: () => todayEt(STARTED), now: () => STARTED,
        send: async () => {},
      }
      const seen = async (id: number): Promise<Seen> => {
        const [row] = await rows(db, `SELECT status, pause_cause AS pauseCause FROM strategy_runs WHERE id = ${id}`)
        const events = (await repos.splitEventRepo.listForRun(id)).map((e): Seen['events'][number] => [e.effectiveOn, e.found, e.closedBy])
        return { status: String(row!.status), pauseCause: row!.pauseCause as string | null, events }
      }
      const tell = async (_d: unknown, run: { id: number }, event: { effectiveOn: string }) => {
        told.push([run.id, event.effectiveOn])
        await db.$client.query(`UPDATE run_split_events SET told_at = 1, asked_at = 1 WHERE run_id = ${run.id} AND effective_on = '${event.effectiveOn}'`)
      }

      await ensureSplitPause(repos, START, STARTED)
      for (let pass = 0; pass < 2; pass++) await openSplitEvents(deps, undefined, tell)
      first = { 1: await seen(1), 2: await seen(2), 3: await seen(3), 4: await seen(4) }

      await addIbCorrection((await repos.ibRunRepo.get(3))!, { kind: 'none' }, { repos, now: nyNowOf(deps) })
      resumed = await seen(3)
      openHolds = (await repos.ibHoldRepo.listForRun(3)).filter((h) => h.toDate === null)
    })
  }, TIMEOUT)

  test('the MR run that was asked and the VR run with an unanswered split are paused once and told once', () => {
    for (const id of [1, 2]) {
      expect(first[id]).toMatchObject({ status: 'paused', pauseCause: 'split' })
      expect(first[id]!.events.map(([day, , closedBy]) => [day, closedBy])).toEqual([[SPLIT_ON, null]])
      expect(told.filter(([run]) => run === id)).toEqual([[id, SPLIT_ON]])
    }
  })

  test('the held IB run keeps its hold and is not told again, and "no split" resumes it', () => {
    expect(first[3]).toMatchObject({ status: 'paused', pauseCause: 'split', events: [[SPLIT_ON, 'jump', null]] })
    expect(told.filter(([run]) => run === 3)).toEqual([])
    expect(resumed).toMatchObject({ status: 'active', pauseCause: null })
    expect(resumed.events.map(([, , closedBy]) => closedBy)).toEqual(['answered'])
    expect(openHolds).toEqual([])
  })

  test('the IB run with an old split is not paused', () => {
    expect(first[4]).toEqual({ status: 'active', pauseCause: null, events: [] })
    expect(told.filter(([run]) => run === 4)).toEqual([])
  })
})
