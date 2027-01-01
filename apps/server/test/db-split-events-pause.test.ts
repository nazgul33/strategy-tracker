import { beforeAll, expect, spyOn, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { emptyState } from '@st/core'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { applyMigrations, getDb } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { todayEt } from '../src/domain/ny-time'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import type { SplitPauseDeps } from '../src/domain/split-pause-types'
import { openSplitEvents } from '../src/wire/split-events'
import { describeIf } from './db-gate'
import { ibRunInput } from './ib-day-fixture'

// Far enough ahead that a run created on any clock is older than the split.
const DAY = '2028-02-10'
const NOW = new Date('2028-02-10T15:45:00Z')

describeIf('db integration: the split pause', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  /** The settings are shared by every DB test, so they are answered here and not stored. */
  const deps = (): SplitPauseDeps => ({
    repos: { ...repos, settingsRepo: { ...repos.settingsRepo, getAll: async () => ({ [SPLIT_HOLD_FROM]: '2027-01-01', [SPLIT_PAUSE_FROM]: '2027-01-01' }) } },
    allowedChatIds: [], lang: 'en', today: () => todayEt(NOW), now: () => NOW, send: async () => {},
  })
  const freshTicker = () => `SP${Math.floor(Math.random() * 1e8)}`

  /** One run of each strategy on a ticker of its own with a due entry of DAY, MR with two open rows and IB with both parts fixed. */
  async function world() {
    const ticker = freshTicker()
    const name = (kind: string) => `${kind}-${ticker}`
    const mr = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name: name('mr'), poolCents: 1_000_000, costPpm: 0 })
    const vr = await repos.vrRunRepo.create({
      ...DEFAULT_VR_SETTINGS, ticker, name: name('vr'), costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2027-02-01',
    })
    const ib = await repos.ibRunRepo.create(ibRunInput(ticker, name('ib'), '2027-02-09'))
    // both hold shares, so each is asked and none is answered by itself
    const held = emptyState(10)
    held.buckets[0] = { index: 0, state: 'held', shares: 30, buyPrice: 1_000_000n, buyFeeCents: 0, filledOn: '2027-01-05' }
    await repos.bucketRepo.saveState(mr, held)
    await repos.vrFillRepo.insert({ runId: vr, side: 'buy', shares: 30, price: 1_000_000n, fee: 0, filledOn: '2027-01-05', source: 'manual' })
    await repos.orderRepo.insertMany((['buy_loc', 'sell_loc'] as const).map((kind, bucketIdx) => (
      { runId: mr, tradeDate: DAY, kind, bucketIdx, limitPrice: 612_000n, shares: 14, status: 'open' as const }
    )))
    const row = { stateJson: '{}', explainJson: '[]', engineVersion: IB_ENGINE_VERSION }
    const orders = JSON.stringify([{ side: 'buy', type: 'loc', kind: 'half', price: '612000', shares: 14, remarks: [] }])
    const part = { ...row, runId: ib, tradeDate: DAY, cycleSeq: 1, price: null, fixedAt: NOW.getTime() / 1000 }
    await repos.ibDayPlanRepo.fix(
      [{ ...part, part: 'limit', ordersJson: '[]' }, { ...part, part: 'close', ordersJson: orders }],
      { ...row, runId: ib, tradeDate: DAY, kind: 'morning', ordersJson: orders, delivery: 'telegram' },
    )
    await repos.splitCalendarRepo.applyAnswer('nasdaq', '2028-01-01', [{ symbol: ticker, effectiveOn: DAY, numerator: 2, denominator: 1, ratioText: '2 : 1' }])
    return { ticker, mr, vr, ib }
  }
  type World = Awaited<ReturnType<typeof world>>

  const state = async (w: World) => ({
    status: [(await repos.runRepo.get(w.mr))!, (await repos.vrRunRepo.get(w.vr))!, (await repos.ibRunRepo.get(w.ib))!].map((r) => [r.status, r.pauseCause]),
    rows: (await repos.orderRepo.listForRun(w.mr)).map((o) => [o.status, o.cancelReason]),
    mark: await repos.ibDayCancelRepo.get(w.ib, DAY),
    events: (await Promise.all([w.mr, w.vr, w.ib].map((id) => repos.splitEventRepo.listForRun(id)))).map((list) => list.map((e) => [e.effectiveOn, e.found, e.closedAt])),
    holds: (await repos.ibHoldRepo.listForRun(w.ib)).map((h) => [h.reason, h.fromDate]),
  })

  test('one pause of each strategy', async () => {
    const w = await world()
    await openSplitEvents(deps(), w.ticker, async (_d, _r, _e, _w, cancelled) => { cancelled?.turn?.done() })
    expect(await state(w)).toEqual({
      status: [['paused', 'split'], ['paused', 'split'], ['paused', 'split']],
      rows: [['cancelled', 'split'], ['cancelled', 'split']],
      mark: { tradeDate: DAY, by: { cause: 'split', splitOn: DAY } },
      events: [[[DAY, 'due', null]], [[DAY, 'due', null]], [[DAY, 'due', null]]],
      holds: [['owner', DAY], ['no-data', DAY]],
    })
  })

  /** Runs `fn` while the statement is refused for the run. */
  const refusing = async (on: 'UPDATE ON strategy_runs' | 'INSERT ON ib_day_logs', where: string, fn: () => Promise<void>) => {
    const trigger = `refuse_pause_${Math.floor(Math.random() * 1e9)}`
    await db.execute(sql.raw(`CREATE TRIGGER ${trigger} BEFORE ${on} FOR EACH ROW IF ${where} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'refused'; END IF`))
    const quiet = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await fn()
    } finally {
      quiet.mockRestore()
      await db.execute(sql.raw(`DROP TRIGGER ${trigger}`))
    }
  }

  test('a throw inside the transaction leaves status, rows, mark and event as they were', async () => {
    const w = await world()
    const before = await state(w)
    const failed: unknown[] = []
    let told = 0
    // MR: after its rows were voided; IB: after the event, the pause and the mark were written
    await refusing('UPDATE ON strategy_runs', `NEW.id IN (${w.mr}, ${w.vr})`, async () => {
      await refusing('INSERT ON ib_day_logs', `NEW.run_id = ${w.ib}`, async () => {
        const seen = spyOn(console, 'error').mockImplementation((_m, run) => { failed.push((run as { runId: number }).runId) })
        await openSplitEvents(deps(), w.ticker, async () => { told += 1 })
        seen.mockRestore()
      })
    })
    expect([failed, told]).toEqual([[w.mr, w.vr, w.ib], 0])
    expect(await state(w)).toEqual(before)
  })
})
