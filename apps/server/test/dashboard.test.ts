import { describe, test, expect } from 'bun:test'
import { emptyState } from '@st/core'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { buildDashboard, expectedCloseDate, loadDashboard, type DashboardRepos, type DashboardRunInput } from '../src/domain/dashboard'
import { loadVrSummaries } from '../src/domain/vr/runs'
import { NO_SNAPSHOT } from './booking-fakes'
import { makeFakes } from './http-fakes'

const TODAY = '2026-11-26'
const EXPECTED = '2026-11-25'
const ORDER_DAY = '2026-11-27' // TODAY is Thanksgiving: the order day is the Friday after it
const run = (over: Partial<DashboardRunInput>): DashboardRunInput => ({
  id: 1, name: 'r', ticker: 'SOXL', status: 'active', shares: 0, cashCents: 0, waiting: 0, lastClose: null, ...over,
})
const at = (date: string, close: bigint) => ({ date, close })

describe('buildDashboard', () => {
  test('a mean reversion run is valued at the stored close plus its cash', () => {
    const d = buildDashboard({ today: TODAY, expectedClose: EXPECTED, mr: [run({ shares: 118, cashCents: 2_010_510, lastClose: at('2026-11-25', 361_800n) })], vr: [], ib: [] })
    expect(d.groups[0].runs[0]).toMatchObject({
      shares: 118, close: 361_800n, closeDate: '2026-11-25', closeMark: null, stockCents: 426_924, cashCents: 2_010_510, valueCents: 2_437_434,
    })
  })

  test('a VR run is valued the same way', () => {
    const d = buildDashboard({ today: TODAY, expectedClose: EXPECTED, mr: [], vr: [run({ shares: 277, cashCents: 1_212_495, lastClose: at('2026-11-25', 714_000n) })], ib: [] })
    expect(d.groups[1].runs[0]).toMatchObject({ stockCents: 1_977_780, valueCents: 3_190_275 })
  })

  test('the stock value rounds at half a cent', () => {
    const d = buildDashboard({ today: TODAY, expectedClose: EXPECTED, mr: [run({ shares: 3, lastClose: at('2026-11-25', 333_350n) })], vr: [], ib: [] })
    expect(d.groups[0].runs[0]!.stockCents).toBe(10_001)
  })

  test('a group total is the sum of its rows', () => {
    const d = buildDashboard({
      today: TODAY,
      expectedClose: EXPECTED,
      mr: [
        run({ id: 1, shares: 118, cashCents: 2_010_510, lastClose: at('2026-11-25', 361_800n) }),
        run({ id: 2, shares: 95, cashCents: 1_705_299, lastClose: at('2026-11-25', 714_000n) }),
      ],
      vr: [],
      ib: [],
    })
    expect(d.groups[0].runs.map((r) => r.valueCents)).toEqual([2_437_434, 2_383_599])
    expect(d.groups[0].totalCents).toBe(4_821_033)
    expect(d.groups[1].totalCents).toBe(0)
  })

  test('shares and no stored close: cash only, marked missing, the group incomplete', () => {
    const d = buildDashboard({ today: TODAY, expectedClose: EXPECTED, mr: [run({ shares: 10, cashCents: 50_000, lastClose: null })], vr: [run({ shares: 0, cashCents: 7 })], ib: [] })
    expect(d.groups[0].runs[0]).toMatchObject({ close: null, closeDate: null, stockCents: null, valueCents: 50_000, closeMark: 'missing' })
    expect(d.groups[0].totalCents).toBe(50_000)
    expect(d.groups[0].incomplete).toBe(true)
    expect(d.groups[1].incomplete).toBe(false)
    expect(d.closeDate).toBeNull()
  })

  test('the page date is the newest close; an earlier row is marked older', () => {
    const d = buildDashboard({
      today: TODAY,
      expectedClose: EXPECTED,
      mr: [run({ id: 1, shares: 1, lastClose: at('2026-11-25', 100_000n) }), run({ id: 2, shares: 1, lastClose: at('2026-11-24', 100_000n) })],
      vr: [],
      ib: [],
    })
    expect(d.closeDate).toBe('2026-11-25')
    expect(d.groups[0].runs[0]).toMatchObject({ closeMark: null, closeDate: '2026-11-25' })
    expect(d.groups[0].runs[1]).toMatchObject({ closeMark: 'older', closeDate: '2026-11-24' })
    expect(d.groups[0].olderClose).toBe(true)
  })

  test('with the rows in different groups only the group of the older row is marked', () => {
    const d = buildDashboard({
      today: TODAY,
      expectedClose: EXPECTED,
      mr: [run({ shares: 1, lastClose: at('2026-11-25', 100_000n) })],
      vr: [run({ shares: 1, lastClose: at('2026-11-24', 100_000n) })],
      ib: [],
    })
    expect(d.closeDate).toBe('2026-11-25')
    expect(d.groups[0].olderClose).toBe(false)
    expect(d.groups[1].olderClose).toBe(true)
    expect(d.groups[1].runs[0]!.closeMark).toBe('older')
  })

  test('a row without shares uses no close and plays no part in the page date', () => {
    const d = buildDashboard({
      today: TODAY,
      expectedClose: EXPECTED,
      mr: [run({ id: 1, shares: 0, cashCents: 900, lastClose: at('2026-11-27', 999_999n) })],
      vr: [run({ id: 2, shares: 5, lastClose: at('2026-11-25', 100_000n) })],
      ib: [],
    })
    expect(d.groups[0].runs[0]).toMatchObject({ close: null, closeDate: null, stockCents: 0, closeMark: null, valueCents: 900 })
    expect(d.closeDate).toBe('2026-11-25')
    expect(d.groups[1].runs[0]!.closeMark).toBeNull()
  })

  test('closed runs are absent and not summed; paused runs are present and summed', () => {
    const lastClose = at('2026-11-25', 100_000n)
    const d = buildDashboard({
      today: TODAY,
      expectedClose: EXPECTED,
      mr: [
        run({ id: 1, status: 'closed', shares: 50, cashCents: 1_000, lastClose }),
        run({ id: 2, status: 'paused', shares: 10, cashCents: 300, lastClose }),
        run({ id: 3, status: 'active', shares: 0, cashCents: 200 }),
      ],
      vr: [run({ id: 4, status: 'closed', shares: 1, cashCents: 5, lastClose })],
      ib: [],
    })
    expect(d.groups[0].runs.map((r) => [r.id, r.status])).toEqual([[2, 'paused'], [3, 'active']])
    expect(d.groups[0].totalCents).toBe(10_500)
    expect(d.groups[1].runs).toEqual([])
    expect(d.groups[1].totalCents).toBe(0)
  })

  test('rows come in ascending id order and the inputs are not reordered', () => {
    const mr = [run({ id: 3 }), run({ id: 1 })]
    const d = buildDashboard({ today: TODAY, expectedClose: EXPECTED, mr, vr: [], ib: [] })
    expect(d.groups[0].runs.map((r) => r.id)).toEqual([1, 3])
    expect(mr.map((r) => r.id)).toEqual([3, 1])
  })

  test('with no run all three groups are present and empty', () => {
    expect(buildDashboard({ today: TODAY, expectedClose: EXPECTED, mr: [], vr: [], ib: [] })).toEqual({
      today: TODAY,
      closeDate: null,
      closesBehind: false,
      groups: [
        { strategy: 'mean-reversion', totalCents: 0, incomplete: false, olderClose: false, runs: [] },
        { strategy: 'value-rebalancing', totalCents: 0, incomplete: false, olderClose: false, runs: [] },
        { strategy: 'infinite-buying', totalCents: 0, incomplete: false, olderClose: false, runs: [] },
      ],
    })
  })

  test('an IB run is valued like the others, in the third group', () => {
    const d = buildDashboard({
      today: TODAY, expectedClose: EXPECTED, mr: [], vr: [],
      ib: [run({ shares: 9, cashCents: 195_100, lastClose: at('2026-11-25', 120_000n) })],
    })
    expect(d.groups[2].strategy).toBe('infinite-buying')
    expect(d.groups[2].runs[0]).toMatchObject({ stockCents: 10_800, cashCents: 195_100, valueCents: 205_900, waiting: 0 })
    expect(d.groups[2].totalCents).toBe(205_900)
    expect(d.groups[0].runs).toEqual([])
  })

  test('IB rows take part in closeDate, the older mark and closesBehind', () => {
    const d = buildDashboard({
      today: TODAY, expectedClose: EXPECTED,
      mr: [run({ id: 1, shares: 1, lastClose: at('2026-11-24', 100_000n) })], vr: [],
      ib: [run({ id: 2, shares: 1, lastClose: at('2026-11-25', 100_000n) }), run({ id: 3, status: 'closed', shares: 1, lastClose: at('2026-11-27', 100_000n) })],
    })
    expect(d.closeDate).toBe('2026-11-25')
    expect(d.closesBehind).toBe(false)
    expect(d.groups[0].olderClose).toBe(true)
    expect(d.groups[2].olderClose).toBe(false)
    expect(d.groups[2].runs.map((r) => r.id)).toEqual([2])
    const only = buildDashboard({ today: '2026-11-24', expectedClose: '2026-11-24', mr: [], vr: [], ib: [run({ shares: 1, lastClose: at('2026-11-23', 100_000n) })] })
    expect(only.closesBehind).toBe(true)
  })

  describe('closesBehind', () => {
    const behind = (expectedClose: string, closeDate: string | null) =>
      buildDashboard({ today: '2026-11-24', expectedClose, mr: [run({ shares: 1, lastClose: closeDate === null ? null : at(closeDate, 100_000n) })], vr: [], ib: [] }).closesBehind

    test('a close dated the expected date is not behind', () => {
      expect(behind('2026-11-24', '2026-11-24')).toBe(false)
    })

    test('a close dated one day before the expected date is behind', () => {
      expect(behind('2026-11-24', '2026-11-23')).toBe(true)
    })

    test('a close newer than expected is not behind', () => {
      expect(behind('2026-11-23', '2026-11-24')).toBe(false)
    })

    test('no row uses a close: false', () => {
      expect(behind('2026-11-24', null)).toBe(false)
      expect(buildDashboard({ today: '2026-11-24', expectedClose: '2026-11-24', mr: [], vr: [], ib: [] }).closesBehind).toBe(false)
    })
  })

  test('name, ticker and the waiting count are carried through', () => {
    const d = buildDashboard({ today: TODAY, expectedClose: EXPECTED, mr: [run({ id: 7, name: 'Alpha', ticker: 'TQQQ', waiting: 3 })], vr: [], ib: [] })
    expect(d.groups[0].runs[0]).toMatchObject({ id: 7, name: 'Alpha', ticker: 'TQQQ', waiting: 3 })
  })
})

describe('expectedCloseDate', () => {
  const cases: [string, string, string, string][] = [
    ['2026-11-24', '17:29', '2026-11-23', 'a trading day before 17:30 expects the previous close'],
    ['2026-11-24', '17:30', '2026-11-24', 'a trading day from 17:30 expects today\'s close'],
    ['2026-11-24', '00:10', '2026-11-23', 'just after midnight expects the previous close'],
    ['2026-11-28', '18:00', '2026-11-27', 'a Saturday expects Friday\'s close'],
    ['2026-11-26', '18:00', '2026-11-25', 'a holiday expects the previous trading day\'s close'],
    ['2026-11-27', '17:30', '2026-11-27', 'the half day from 17:30 expects its own close'],
    ['2026-11-27', '17:29', '2026-11-25', 'the half day before 17:30 expects the day before the holiday'],
  ]
  for (const [today, time, want, why] of cases) {
    test(`${today} at ${time} -> ${want}: ${why}`, () => {
      expect(expectedCloseDate(today, time)).toBe(want)
    })
  }
})

describe('loadDashboard', () => {
  const heldState = () => {
    const st = emptyState(10)
    const held = { index: 0, state: 'held' as const, shares: 100, buyPrice: 361_800n, buyFeeCents: 0, filledOn: '2026-11-03' }
    st.buckets[0] = held
    st.buckets[1] = { ...held, index: 1, state: 'force_sell', shares: 18 }
    st.cashCents = 2_010_510
    return st
  }
  const mrInput = (name: string, initialRunState = heldState(), ticker = 'SOXL') =>
    ({ strategyKey: 'mean-reversion', ticker, name, poolCents: 1_000_000, costPpm: 0, initialRunState })
  const vrInput = (name: string, ticker = 'TQQQ') =>
    ({ ...DEFAULT_VR_SETTINGS, ticker, name, costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
  const pend = (runId: number) =>
    ({ runId, captureId: null, bucketIdx: null, side: 'buy' as const, ticker: 'SOXL', shares: 5, price: 100_000n, fee: null, filledOn: '2026-11-06', status: 'pending' as const, ...NO_SNAPSHOT })

  test('the fakes fit DashboardRepos', () => {
    const r: DashboardRepos = makeFakes().repos
    expect(r).toBeDefined()
  })

  test('mean reversion: shares of the non-empty buckets, the state cash, and the pending rows of the run', async () => {
    const f = makeFakes()
    const a = await f.repos.runRepo.create(mrInput('A'))
    const b = await f.repos.runRepo.create(mrInput('B'))
    await f.repos.pendingRepo.insert(pend(a))
    await f.repos.pendingRepo.insert(pend(a))
    const decided = await f.repos.pendingRepo.insert(pend(a))
    await f.repos.pendingRepo.decide(decided, 'rejected', { side: 'buy', shares: 5, price: 100_000n, fee: 0, filledOn: '2026-11-06', bucketIdx: 0 })
    await f.repos.pendingRepo.insert(pend(b))
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'SOXL', tradeDate: '2026-11-25', close: 361_800n }])
    const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(d.groups[0].runs).toHaveLength(2)
    expect(d.groups[0].runs[0]).toMatchObject({ id: a, shares: 118, cashCents: 2_010_510, waiting: 2, stockCents: 426_924, valueCents: 2_437_434, close: 361_800n })
    expect(d.groups[0].runs[1]).toMatchObject({ id: b, waiting: 1 })
    expect(d.groups[1].runs).toEqual([])
  })

  test('a VR row carries the books and the value of the VR summary', async () => {
    const f = makeFakes()
    const id = await f.repos.vrRunRepo.create(vrInput('Q'))
    await f.repos.vrFillRepo.insert({ runId: id, side: 'buy', shares: 100, price: 450_000n, fee: 30, filledOn: '2026-11-04', source: 'manual' })
    await f.repos.vrFillRepo.insert({ runId: id, side: 'sell', shares: 20, price: 480_000n, fee: 10, filledOn: '2026-11-06', source: 'manual' })
    await f.repos.vrCashRepo.insert({ runId: id, kind: 'deposit', amountCents: 50_000, movedOn: '2026-11-05', note: null, cycleId: null })
    await f.repos.vrPendingRepo.insertMany([{ runId: id, captureId: 1, side: 'buy', shares: 1, price: 500_000n, fee: null, filledOn: '2026-11-06', dateRead: true, dupPrice: null, orderPrice: null }])
    await f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'TQQQ', tradeDate: '2026-11-09', close: 460_000n }, { ticker: 'TQQQ', tradeDate: '2026-11-10', close: 470_000n },
    ])
    const summary = (await loadVrSummaries({ repos: f.repos, today: TODAY }))[0]!
    const row = (await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })).groups[1].runs[0]!
    expect(summary.shares).toBe(80)
    expect(row).toMatchObject({ id, shares: summary.shares, cashCents: summary.poolCents, valueCents: summary.valueCents, waiting: 1, close: 470_000n, closeDate: '2026-11-10' })
  })

  test('a VR run with opening cash only and no stored close is worth its Pool and is not marked', async () => {
    const f = makeFakes()
    const id = await f.repos.vrRunRepo.create(vrInput('New', 'NOPE'))
    const summary = (await loadVrSummaries({ repos: f.repos, today: TODAY }))[0]!
    expect(summary.valueCents).toBeNull()
    const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(d.groups[1].runs[0]).toMatchObject({ id, shares: 0, stockCents: 0, valueCents: 1_000_000, closeMark: null, close: null, closeDate: null })
    expect(d.groups[1].incomplete).toBe(false)
    expect(d.closeDate).toBeNull()
  })

  test('paused runs are loaded and closed runs are not', async () => {
    const f = makeFakes()
    const paused = await f.repos.runRepo.create(mrInput('P'))
    const closed = await f.repos.runRepo.create(mrInput('C'))
    await f.repos.runRepo.updateStatus(paused, 'paused')
    await f.repos.runRepo.updateStatus(closed, 'closed')
    const vp = await f.repos.vrRunRepo.create(vrInput('VP'))
    const vc = await f.repos.vrRunRepo.create(vrInput('VC'))
    await f.repos.vrRunRepo.updateStatus(vp, 'paused')
    await f.repos.vrRunRepo.updateStatus(vc, 'closed')
    const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(d.groups[0].runs.map((r) => [r.id, r.status])).toEqual([[paused, 'paused']])
    expect(d.groups[1].runs.map((r) => [r.id, r.status])).toEqual([[vp, 'paused']])
  })

  describe('infinite buying', () => {
    const ibInput = (name: string, ticker = 'TQQQ') => ({ ...defaultIbSettings(ticker, 200_000), ticker, name, costPpm: 0, startDate: '2026-11-02' })
    const buy = (runId: number, shares: number, price: bigint) =>
      ({ runId, side: 'buy' as const, shares, price, fee: 0, filledOn: '2026-11-03', source: 'manual' as const, orderKind: null, orderPrice: null })

    test('a row carries the books of the current cycle: its shares, its cash plus the surplus, no waiting', async () => {
      const f = makeFakes()
      const id = await f.repos.ibRunRepo.create(ibInput('I'))
      await f.repos.ibFillRepo.insert(buy(id, 4, 100_000n))
      const mark = (await f.repos.ibFillRepo.listForRun(id)).at(-1)!.id
      await f.repos.ibCycleRepo.open({ runId: id, seq: 2, startDate: '2026-11-10', poolCents: 200_000, surplusCents: 5_000, splits: 40, volatilityPpm: 150_000, costPpm: 0, openFillId: mark })
      await f.repos.ibFillRepo.insert(buy(id, 9, 110_000n))
      await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-25', close: 120_000n }])
      const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
      expect(d.groups[2].runs).toHaveLength(1)
      expect(d.groups[2].runs[0]).toMatchObject({
        id, shares: 9, close: 120_000n, closeDate: '2026-11-25', stockCents: 10_800, cashCents: 195_100, valueCents: 205_900, waiting: 0,
      })
      expect(d.groups[2].totalCents).toBe(205_900)
      expect(d.groups[0].runs).toEqual([])
      expect(d.groups[1].runs).toEqual([])
    })

    test('an assumed split shows the doubled share count', async () => {
      const f = makeFakes()
      const id = await f.repos.ibRunRepo.create(ibInput('I'))
      await f.repos.ibFillRepo.insert(buy(id, 9, 110_000n))
      await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-11-10', numerator: 2, denominator: 1 }, [], null)
      await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-25', close: 60_000n }])
      const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
      expect(d.groups[2].runs[0]).toMatchObject({ id, shares: 18, close: 60_000n, closeDate: '2026-11-25', stockCents: 10_800, cashCents: 190_100, valueCents: 200_900 })
    })

    test('a denied split shows the old share count and the close read through the adjustment', async () => {
      const f = makeFakes()
      const id = await f.repos.ibRunRepo.create(ibInput('I'))
      await f.repos.ibFillRepo.insert(buy(id, 9, 110_000n))
      await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-11-10', numerator: 2, denominator: 1 }, [], null)
      await f.repos.ibCorrectionRepo.insert({ runId: id, kind: 'none', effectiveOn: '2026-11-10', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null })
      await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-09', close: 60_000n }])
      const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
      expect(d.groups[2].runs[0]).toMatchObject({ id, shares: 9, close: 120_000n, closeDate: '2026-11-09', stockCents: 10_800, cashCents: 190_100, valueCents: 200_900 })
    })

    test('the IB row counts the assumed fill', async () => {
      const f = makeFakes()
      const id = await f.repos.ibRunRepo.create(ibInput('I'))
      await f.repos.ibFillRepo.insert(buy(id, 4, 100_000n))
      // 11-25: a buy of 9 at $11.00 or less was sent and the day closed at $10.50. Nothing is booked for that day.
      await f.repos.ibDayLogRepo.insert({
        runId: id, tradeDate: '2026-11-25', kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: '{"cycleSeq":1}',
        ordersJson: JSON.stringify([{ side: 'buy', type: 'loc', kind: 'main', price: '110000', shares: 9, remarks: [] }]),
      })
      await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-25', close: 105_000n }])
      const load = () => loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
      expect((await load()).groups[2].runs[0]).toMatchObject({
        id, shares: 13, close: 105_000n, closeDate: '2026-11-25', stockCents: 13_650, cashCents: 200_000 - 4_000 - 9_450, valueCents: 200_200,
      })
      // Settled as nothing filled, the day counts no fill.
      await f.repos.ibSettledDayRepo.mark(id, '2026-11-25', 'manual')
      expect((await load()).groups[2].runs[0]).toMatchObject({ id, shares: 4, stockCents: 4_200, cashCents: 196_000, valueCents: 200_200 })
    })

    test('paused runs are loaded and closed runs are not; reading writes nothing', async () => {
      const f = makeFakes()
      const paused = await f.repos.ibRunRepo.create(ibInput('P'))
      const closed = await f.repos.ibRunRepo.create(ibInput('C'))
      const live = await f.repos.ibRunRepo.create(ibInput('L'))
      await f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
      await f.repos.ibRunRepo.updateStatus(closed, 'closed', null)
      const before = JSON.stringify([f.ib.cycles, f.ib.fills, f.ib.holds, f.ib.logs], (_k, v) => (typeof v === 'bigint' ? String(v) : v))
      const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
      expect(d.groups[2].runs.map((r) => [r.id, r.status])).toEqual([[paused, 'paused'], [live, 'active']])
      expect(d.groups[2].runs[0]).toMatchObject({ shares: 0, stockCents: 0, cashCents: 200_000, valueCents: 200_000 })
      expect(JSON.stringify([f.ib.cycles, f.ib.fills, f.ib.holds, f.ib.logs], (_k, v) => (typeof v === 'bigint' ? String(v) : v))).toBe(before)
    })
  })

  test('the closes of a ticker are read once however many runs use it', async () => {
    const f = makeFakes()
    await f.repos.runRepo.create(mrInput('A', heldState(), 'TQQQ'))
    await f.repos.runRepo.create(mrInput('B', heldState(), 'TQQQ'))
    await f.repos.vrRunRepo.create(vrInput('Q', 'TQQQ'))
    await f.repos.vrRunRepo.create(vrInput('S', 'SOXL'))
    const calls: string[] = []
    const repos = {
      ...f.repos,
      priceHistoryRepo: { listForTicker: async (t: string) => { calls.push(t); return f.repos.priceHistoryRepo.listForTicker(t) } },
    }
    await loadDashboard({ repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(calls.filter((t) => t === 'TQQQ')).toHaveLength(1)
    expect(calls.filter((t) => t === 'SOXL')).toHaveLength(1)
  })
})
