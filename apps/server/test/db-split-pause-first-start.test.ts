// The deploy of the split pause over a database of the code before it: rows of the old shape, the migrations 0061 to 0064 and `main`'s first
// start on them, then a second start and the next morning (`boot`, a process each).
import { test, expect, beforeAll } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { getRepos } from '../src/db/repos'
import { readLocked } from '../src/domain/ib/runs'
import { buildIbSummary } from '../src/domain/ib/view'
import { nyNowOf } from '../src/domain/ib/order-day'
import { todayEt } from '../src/domain/ny-time'
import { findSplitRun } from '../src/domain/run-split-answer'
import { sharesBefore } from '../src/domain/run-split-view'
import { describeIf } from './db-gate'
import { allMigrations, migrateTo, rows, withScratch, type ScratchDb } from './scratch-db-fixture'
import { boot, type BootReport, type BootSent } from './server-boot'
import { CLOSES, DEPLOY_DAY, OWNER_ON, PRICES, RUNS, SPLIT_ON, insertOldRows } from './split-first-start-rows'

const TIMEOUT = 180_000
/** 0000 to 0060: the schema production has before the deploy. */
const BEFORE = 61
const NEXT_DAY = '2027-02-17'
const FIRST_START = `${DEPLOY_DAY}T13:00:00Z`
const SECOND_START = `${DEPLOY_DAY}T13:30:00Z`
const BOOKS = [
  'mr_runs', 'mr_buckets', 'mr_fills', 'mr_ledger', 'mr_orders', 'vr_runs', 'vr_cycles', 'vr_fills', 'vr_cash_moves', 'ib_runs', 'ib_cycles', 'ib_fills',
  'ib_corrections', 'ib_holds', 'ib_settled_days', 'run_split_answers', 'price_splits', 'split_calendar',
]

type Name = keyof typeof RUNS
const NAMES = Object.keys(RUNS) as Name[]
const name = (r: Name) => `run ${RUNS[r].ticker}`
/** The first line of each message about the run, in the order sent. */
const about = (sends: BootSent[], r: Name) => sends.filter((s) => s.text.includes(name(r))).map((s) => s.text.split('\n')[0]!)
const perRun = <T>(of: (r: Name) => T) => Object.fromEntries(NAMES.map((r) => [r, of(r)])) as Record<Name, T>

const head = (r: Name, day: string) => t('split-pause-head', 'en', { ticker: RUNS[r].ticker, ratio: '2 for 1', day, id: RUNS[r].id, name: name(r) })
const line = (key: 'ask' | 'jump' | 'missing', r: Name, since: string) => t(`split-pause-line-${key}`, 'en', {
  id: RUNS[r].id, name: name(r), ticker: RUNS[r].ticker, ratio: '2 for 1', since: t('split-pause-since', 'en', { day: since }),
})
const ibList = (r: Name, date: string) => t('ib-orders-head', 'en', { name: name(r), ticker: RUNS[r].ticker, date, cycle: 1 })

const tables = async (db: ScratchDb) => (await rows(db, "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME")).map((r) => String(r.name))
const columns = async (db: ScratchDb, table: string) => (await rows(db, `SHOW COLUMNS FROM \`${table}\``)).map((r) => String(r.Field))
/** Every row of the table as text, in an order of its own, with only `cols` when given. */
const stored = async (db: ScratchDb, table: string, cols?: string[]) =>
  (await rows(db, `SELECT ${cols ? cols.map((c) => `\`${c}\``).join(', ') : '*'} FROM \`${table}\``)).map((r) => JSON.stringify(r)).sort()
const everything = async (db: ScratchDb) => Object.fromEntries(await Promise.all((await tables(db)).map(async (x) => [x, await stored(db, x)])))

const EVENTS = `SELECT run_id, DATE_FORMAT(effective_on, '%Y-%m-%d') AS day, found, numerator, was, told_at IS NOT NULL AS told, asked_at, closed_by
  FROM run_split_events ORDER BY run_id, effective_on`

/** What each run holds, as the server reads its books. */
async function holdings(db: ScratchDb) {
  const repos = getRepos(db)
  const now = nyNowOf({ today: () => todayEt(new Date(SECOND_START)), now: () => new Date(SECOND_START) })
  const out: Record<string, number | [number, number]> = {}
  for (const r of NAMES) {
    const ib = await repos.ibRunRepo.get(RUNS[r].id)
    if (ib) {
      const { shares, cashCents } = buildIbSummary({ ...(await readLocked(ib, { repos, now })), waitingCount: 0 })
      out[r] = [shares, cashCents]
    } else {
      out[r] = await sharesBefore(repos, (await findSplitRun(repos, RUNS[r].id))!, '9999-12-31', await repos.runSplitRepo.listForRun(RUNS[r].id))
    }
  }
  return out
}

describeIf('the first start with the split pause, on rows from before migration 0061 (db)', () => {
  const schema = { before: [] as string[], after: [] as string[], dropped: [] as string[], migrations: [0, 0], noticeKinds: '' }
  let books: { before: Record<string, string[]>; after: Record<string, string[]> }
  let first: BootReport, second: BootReport, nextDay: BootReport
  let firstRuns: Record<string, unknown>[], firstEvents: Record<string, unknown>[], nextRuns: Record<string, unknown>[]
  let firstParts: Record<string, unknown>[]
  let held: Awaited<ReturnType<typeof holdings>>
  let secondDump: [Record<string, string[]>, Record<string, string[]>]
  let answers: [string[], string[]]

  beforeAll(async () => {
    await withScratch(async (db, url) => {
      await migrateTo(db, BEFORE)
      await insertOldRows(db)
      const count = async () => Number((await rows(db, 'SELECT COUNT(*) AS n FROM __drizzle_migrations'))[0]!.n)
      schema.migrations[0] = await count()
      schema.before = await tables(db)
      const cols: Record<string, string[]> = {}
      for (const x of BOOKS) cols[x] = await columns(db, x)
      const before: Record<string, string[]> = {}
      for (const x of BOOKS) before[x] = await stored(db, x, cols[x]!.filter((c) => c !== 'hold_reason'))

      const plan = { url, closes: CLOSES, prices: PRICES }
      first = await boot({ ...plan, at: FIRST_START, steps: [{ run: 'start-up', at: FIRST_START }] })
      schema.migrations[1] = await count()
      schema.after = await tables(db)
      for (const x of BOOKS) {
        const now = await columns(db, x)
        schema.dropped.push(...cols[x]!.filter((c) => !now.includes(c)).map((c) => `${x}.${c}`))
      }
      schema.noticeKinds = String((await rows(db, "SHOW COLUMNS FROM ib_day_notices LIKE 'kind'"))[0]!.Type)
      const after: Record<string, string[]> = {}
      for (const x of BOOKS) after[x] = await stored(db, x, cols[x]!.filter((c) => c !== 'hold_reason'))
      books = { before, after }
      firstRuns = await rows(db, 'SELECT status, pause_cause AS cause FROM strategy_runs ORDER BY id')
      firstEvents = await rows(db, EVENTS)
      firstParts = await rows(db, "SELECT run_id, DATE_FORMAT(trade_date, '%Y-%m-%d') AS day, part, voided FROM ib_day_plans ORDER BY run_id, trade_date, part")
      held = await holdings(db)

      const untouched = await everything(db)
      second = await boot({ ...plan, at: SECOND_START, steps: [{ run: 'start-up', at: SECOND_START }] })
      secondDump = [untouched, await everything(db)]

      // The provider's record of a new split of the run that went on over the old one.
      await db.$client.query(`INSERT INTO price_splits (ticker, effective_on, numerator, denominator, source) VALUES ('IBA', '${NEXT_DAY}', 2, 1, 'provider')`)
      const answered = await stored(db, 'run_split_answers')
      const at = (hm: string) => ({ at: `${NEXT_DAY}T${hm}:00Z` })
      nextDay = await boot({ ...plan, ...at('09:29'), steps: [{ run: 'early', ...at('09:30') }, { run: 'morning', ...at('12:30') }] })
      answers = [answered, await stored(db, 'run_split_answers')]
      nextRuns = await rows(db, 'SELECT status, pause_cause AS cause FROM strategy_runs ORDER BY id')
    })
  }, TIMEOUT)

  const runsOf = (list: Record<string, unknown>[]) => perRun((r) => `${list[RUNS[r].id - 1]!.status} ${list[RUNS[r].id - 1]!.cause}`)

  test('the four migrations run, and only the asks table and the hold reason go', () => {
    expect(schema.migrations).toEqual([BEFORE, allMigrations().length])
    expect(allMigrations().length - BEFORE).toBe(4)
    expect(schema.before.filter((x) => !schema.after.includes(x))).toEqual(['run_split_asks'])
    expect(schema.dropped).toEqual(['ib_runs.hold_reason'])
    expect(schema.noticeKinds).toContain("'old-price'")
  })

  test('the first-start step pauses nothing new: only the held IB runs get the cause split', () => {
    const cause = first.started.runs.map((r) => `${r.status} ${r.pauseCause}`)
    expect(perRun((r) => cause[RUNS[r].id - 1]!)).toEqual({
      ...perRun(() => 'active null'), ibPremarket: 'paused split', ibMissing: 'paused split',
    })
  })

  test('each asked question and each held run is kept as an event; each split he entered gets a closed one', () => {
    const askedAt = Date.UTC(2027, 1, 10, 12, 30) / 1000
    const e = (r: Name, o: Record<string, unknown>) => ({
      run_id: RUNS[r].id, day: SPLIT_ON, found: 'recorded', numerator: 2, was: 'active', told: 0, asked_at: askedAt, closed_by: null, ...o,
    })
    const told = { told: 1, asked_at: null }
    const got = first.started.events.map(({ run_id, day, found, was, told_at, asked_at, closed_by }) => ({ run_id, day, found, was, told: told_at === null ? 0 : 1, asked_at, closed_by }))
    const expected = [
      e('mrAsked', {}), e('vrDue', { found: 'due' }), e('mrConfirmed', { closed_by: 'answered' }), e('vrDenied', { closed_by: 'answered' }),
      e('ibPremarket', { found: 'jump', numerator: null, ...told }), e('ibMissing', { found: 'missing', numerator: null, ...told }),
      e('ibOwner', { day: OWNER_ON, closed_by: 'answered', ...told }), e('mrOwner', { day: OWNER_ON, closed_by: 'answered', ...told }),
    ]
    expect(got).toEqual(expected.map(({ numerator: _n, ...row }) => row))
    // and the ratios, which the first look leaves as the step and the migrations wrote them
    expect(firstEvents.filter((x) => x.run_id !== RUNS.vrUnasked.id).map((x) => x.numerator)).toEqual(expected.map((x) => x.numerator))
  })

  test('the first look after the start pauses the MR and VR runs with an unanswered split, and no other', () => {
    expect(runsOf(firstRuns)).toEqual({
      ...perRun(() => 'active null'),
      mrAsked: 'paused split', vrDue: 'paused split', vrUnasked: 'paused split', ibPremarket: 'paused split', ibMissing: 'paused split',
    })
  })

  test('they get the pause message, the held IB runs the daily line alone, and an answered split nothing', () => {
    expect(perRun((r) => about(first.sends, r))).toEqual({
      ...perRun((): string[] => []),
      mrAsked: [head('mrAsked', SPLIT_ON)], vrDue: [head('vrDue', SPLIT_ON)], vrUnasked: [head('vrUnasked', SPLIT_ON)],
      ibPremarket: [line('jump', 'ibPremarket', DEPLOY_DAY)], ibMissing: [line('missing', 'ibMissing', DEPLOY_DAY)],
      // not paused for a split older than the first start: the day's list goes out
      ibCarried: [ibList('ibCarried', DEPLOY_DAY)], ibOwner: [ibList('ibOwner', DEPLOY_DAY)],
    })
    expect(first.sends).toHaveLength(7)
    expect(first.sends.flatMap((s) => s.buttons.filter((b) => b.startsWith('sp:')))).toEqual(
      (['mrAsked', 'vrDue', 'vrUnasked'] as const).flatMap((r) => [`sp:c:${RUNS[r].id}:${SPLIT_ON}:0:60`, `sp:n:${RUNS[r].id}:${SPLIT_ON}`]))
  })

  test('no run\'s shares, cash or fills change, and no answer is lost', () => {
    expect(books.after).toEqual(books.before)
    // "unchanged" says something only of a table with rows: these have none
    expect(BOOKS.filter((x) => books.before[x]!.length === 0)).toEqual(['ib_settled_days'])
    expect(books.before.run_split_answers).toHaveLength(4)
    expect(books.before.ib_corrections).toHaveLength(1)
    expect(held).toEqual({
      mrAsked: 30, vrDue: 30, vrUnasked: 30, mrConfirmed: 60, vrDenied: 30, mrDenied: 30,
      ibPremarket: [8, 904_000], ibMissing: [8, 960_000], ibCarried: [16, 920_000], ibSent: [8, 960_000],
      ibOwner: [16, 920_000], mrOwner: 60, mrPlain: 30, vrPlain: 30,
    })
  })

  test('the start writes the parts of the sent days, and today\'s orders are not sent again', () => {
    expect(first.logs).toContain('[main] ib day plans: 10 parts written')
    expect(first.logs.filter((l) => /day plan not written|backfill failed/.test(l))).toEqual([])
    const days = (id: number) => firstParts.filter((p) => p.run_id === id).map((p) => `${p.day} ${p.part} ${p.voided}`)
    const parts = (...list: string[]) => list.flatMap((d) => [`${d} limit 0`, `${d} close 0`])
    expect(days(RUNS.ibCarried.id)).toEqual([...parts(SPLIT_ON, '2027-02-11', '2027-02-12'), ...parts(DEPLOY_DAY)])
    expect(days(RUNS.ibSent.id)).toEqual(parts('2027-02-12', DEPLOY_DAY))
    expect(about(first.sends, 'ibSent')).toEqual([])
    expect(first.logs).toContain('ib morning (start-up): 2 sent, 2 paused, 0 skipped, 0 waiting, 0 failed')
  })

  test('a second start changes nothing and says nothing', () => {
    expect(second.sends).toEqual([])
    expect(secondDump[1]).toEqual(secondDump[0])
    expect(second.logs.filter((l) => l.includes('ib day plans'))).toEqual([])
    expect(second.logs).toContain('ib morning (start-up): idle')
  })

  test('the next morning the paused runs get the daily line alone, and an answered split asks nothing again', () => {
    for (const [r, text] of [
      ['mrAsked', line('ask', 'mrAsked', SPLIT_ON)], ['vrDue', line('ask', 'vrDue', SPLIT_ON)], ['vrUnasked', line('ask', 'vrUnasked', DEPLOY_DAY)],
      ['ibPremarket', line('jump', 'ibPremarket', DEPLOY_DAY)], ['ibMissing', line('missing', 'ibMissing', DEPLOY_DAY)],
    ] as const) expect(about(nextDay.sends, r), r).toEqual([text])
    for (const r of ['mrConfirmed', 'vrDenied', 'mrDenied', 'ibOwner', 'mrOwner', 'mrPlain', 'vrPlain'] as const) {
      expect(about(nextDay.sends, r), r).toHaveLength(1)
      expect(about(nextDay.sends, r)[0], r).toStartWith(`${name(r)}  ${RUNS[r].ticker}`)
      expect(runsOf(nextRuns)[r], r).toBe('active null')
    }
    expect(nextDay.sends.filter((s) => s.buttons.some((b) => /^sp:[cn]:/.test(b)))).toEqual([])
    expect(answers[1]).toEqual(answers[0])
  })

  test('a new split stops the IB run that went on over the old one', () => {
    expect(runsOf(nextRuns).ibCarried).toBe('paused split')
    // and, as for any paused IB run with open days, the pass says how many wait to be settled
    expect(about(nextDay.sends, 'ibCarried')).toEqual([head('ibCarried', NEXT_DAY), t('ib-paused-day', 'en', { name: name('ibCarried'), ticker: RUNS.ibCarried.ticker, n: 4 })])
    expect(nextDay.sends.find((s) => s.text.startsWith(head('ibCarried', NEXT_DAY)))!.buttons).toEqual([`sp:r:${RUNS.ibCarried.id}:${NEXT_DAY}`])
  })
})
