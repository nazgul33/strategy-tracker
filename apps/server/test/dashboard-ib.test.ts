import { describe, test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { buildDashboard, loadDashboard, type DashboardRunInput } from '../src/domain/dashboard'
import { makeFakes } from './http-fakes'
import { decideReject } from './ib-review-fixture'
import { insertLogRow } from './ib-plan-fixture'

const TODAY = '2026-11-26'
const EXPECTED = '2026-11-25'
const ORDER_DAY = '2026-11-27' // TODAY is Thanksgiving: the order day is the Friday after it
const run = (over: Partial<DashboardRunInput>): DashboardRunInput => ({
  id: 1, name: 'r', ticker: 'SOXL', status: 'active', shares: 0, cashCents: 0, waiting: 0, lastClose: null, ...over,
})
const at = (date: string, close: bigint) => ({ date, close })

describe('buildDashboard: infinite buying', () => {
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
})

describe('loadDashboard: infinite buying', () => {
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
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-11-10', numerator: 2, denominator: 1 }, [])
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-25', close: 60_000n }])
    const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(d.groups[2].runs[0]).toMatchObject({ id, shares: 18, close: 60_000n, closeDate: '2026-11-25', stockCents: 10_800, cashCents: 190_100, valueCents: 200_900 })
  })

  test('a denied split shows the old share count and the close read through the adjustment', async () => {
    const f = makeFakes()
    const id = await f.repos.ibRunRepo.create(ibInput('I'))
    await f.repos.ibFillRepo.insert(buy(id, 9, 110_000n))
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-11-10', numerator: 2, denominator: 1 }, [])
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
    await insertLogRow(f.repos, {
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

  test('waiting is the number of open assumed days of the run; a settled day is not waiting', async () => {
    const f = makeFakes()
    const id = await f.repos.ibRunRepo.create(ibInput('I'))
    f.ib.runs.find((r) => r.id === id)!.assumeFrom = '2026-11-02'
    await f.repos.ibFillRepo.insert(buy(id, 4, 100_000n))
    const sent = (tradeDate: string, orders: unknown[]) => insertLogRow(f.repos, {
      runId: id, tradeDate, kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: '{"cycleSeq":1}', ordersJson: JSON.stringify(orders),
    })
    const bought = { side: 'buy', type: 'loc', kind: 'main', price: '110000', shares: 9, remarks: [] }
    // 11-24 and 11-25: the close of $10.50 fills the buy of 9 at $11.00 or less; 11-20: the close of $12.00 fills nothing.
    await sent('2026-11-20', [bought])
    await sent('2026-11-24', [bought])
    await sent('2026-11-25', [bought])
    await f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'TQQQ', tradeDate: '2026-11-20', close: 120_000n }, { ticker: 'TQQQ', tradeDate: '2026-11-24', close: 105_000n },
      { ticker: 'TQQQ', tradeDate: '2026-11-25', close: 105_000n },
    ])
    const load = () => loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    // 11-20 fills nothing (closed above the order): not open; 11-24 and 11-25 each count a buy.
    expect((await load()).groups[2].runs[0]).toMatchObject({ id, waiting: 2 })
    await f.repos.ibSettledDayRepo.mark(id, '2026-11-24', 'manual')
    expect((await load()).groups[2].runs[0]).toMatchObject({ id, waiting: 1 })
    // A paused run is waiting too; a closed one is not listed.
    await f.repos.ibRunRepo.updateStatus(id, 'paused')
    expect((await load()).groups[2].runs[0]).toMatchObject({ id, status: 'paused', waiting: 1 })
    await f.repos.ibSettledDayRepo.mark(id, '2026-11-25', 'manual')
    expect((await load()).groups[2].runs[0]).toMatchObject({ id, waiting: 0 })
  })

  test('the IB waiting figure is the open assumed days plus the waiting screenshot rows', async () => {
    const f = makeFakes()
    const id = await f.repos.ibRunRepo.create(ibInput('I'))
    const other = await f.repos.ibRunRepo.create(ibInput('O', 'SOXL'))
    f.ib.runs.find((r) => r.id === id)!.assumeFrom = '2026-11-02'
    await f.repos.ibFillRepo.insert(buy(id, 4, 100_000n))
    await insertLogRow(f.repos, {
      runId: id, tradeDate: '2026-11-25', kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: '{"cycleSeq":1}',
      ordersJson: JSON.stringify([{ side: 'buy', type: 'loc', kind: 'main', price: '110000', shares: 9, remarks: [] }]),
    })
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-25', close: 105_000n }])
    const row = (runId: number) => ({ runId, captureId: 7, side: 'buy' as const, shares: 1, price: 100_000n, fee: null, filledOn: '2026-11-24', dateRead: true, dupPrice: null, orderPrice: null })
    const load = async () => (await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })).groups[2].runs.map((r) => [r.id, r.waiting])
    // One open assumed day.
    expect(await load()).toEqual([[id, 1], [other, 0]])
    const [a, b] = await f.repos.ibPendingRepo.insertMany([row(id), row(id), row(other)])
    expect(await load()).toEqual([[id, 3], [other, 1]])
    // A decided row stops counting.
    await f.repos.ibPendingRepo.reject(id, a!, decideReject(id, a!))
    expect(await load()).toEqual([[id, 2], [other, 1]])
    // A paused run counts them too.
    await f.repos.ibRunRepo.updateStatus(id, 'paused')
    expect(await load()).toEqual([[id, 2], [other, 1]])
    await f.repos.ibSettledDayRepo.mark(id, '2026-11-25', 'manual')
    await f.repos.ibPendingRepo.reject(id, b!, decideReject(id, b!))
    expect(await load()).toEqual([[id, 0], [other, 1]])
  })

  test('the dashboard after an unread sell-out counts cycle 2', async () => {
    const f = makeFakes()
    const id = await f.repos.ibRunRepo.create(ibInput('I'))
    await f.repos.ibFillRepo.insert(buy(id, 9, 110_000n))
    await f.repos.ibFillRepo.insert({ ...buy(id, 9, 120_000n), side: 'sell', filledOn: '2026-11-04' })
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-25', close: 120_000n }])
    expect(f.ib.cycles).toHaveLength(1)
    const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(d.groups[2].runs[0]).toMatchObject({ id, shares: 0, cashCents: 200_900, valueCents: 200_900, waiting: 0 })
    expect(f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: '2026-11-05', poolCents: 200_000, surplusCents: 900 }])
  })

  test('paused runs are loaded and closed runs are not; reading writes nothing', async () => {
    const f = makeFakes()
    const paused = await f.repos.ibRunRepo.create(ibInput('P'))
    const closed = await f.repos.ibRunRepo.create(ibInput('C'))
    const live = await f.repos.ibRunRepo.create(ibInput('L'))
    await f.repos.ibRunRepo.updateStatus(paused, 'paused')
    await f.repos.ibRunRepo.updateStatus(closed, 'closed')
    const before = JSON.stringify([f.ib.cycles, f.ib.fills, f.ib.holds, f.ib.logs], (_k, v) => (typeof v === 'bigint' ? String(v) : v))
    const d = await loadDashboard({ repos: f.repos, today: TODAY, expectedClose: EXPECTED, ibAssumeBefore: ORDER_DAY })
    expect(d.groups[2].runs.map((r) => [r.id, r.status])).toEqual([[paused, 'paused'], [live, 'active']])
    expect(d.groups[2].runs[0]).toMatchObject({ shares: 0, stockCents: 0, cashCents: 200_000, valueCents: 200_000 })
    expect(JSON.stringify([f.ib.cycles, f.ib.fills, f.ib.holds, f.ib.logs], (_k, v) => (typeof v === 'bigint' ? String(v) : v))).toBe(before)
  })
})

describe('loadDashboard: a plan a price of today blocks', () => {
  const FRIDAY = '2026-11-27'
  /** An IB run with 9 shares and the close of the trading day before Friday, and Friday's price. */
  async function priced(price: bigint) {
    const f = makeFakes()
    const id = await f.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 200_000), ticker: 'TQQQ', name: 'I', costPpm: 0, startDate: '2026-11-02' })
    f.ib.runs[0]!.createdAt = '2026-11-02 12:00:00'
    await f.repos.ibFillRepo.insert({ runId: id, side: 'buy', shares: 9, price: 110_000n, fee: 0, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null })
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-11-25', close: 120_000n }])
    await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: FRIDAY, price, source: 'premarket' })
    const owner = (effectiveOn: string) => f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn, numerator: 2, denominator: 1 })
    const blockedOf = async (orderDay = FRIDAY) => (await loadDashboard({ repos: f.repos, today: FRIDAY, expectedClose: EXPECTED, ibAssumeBefore: orderDay })).groups[2].runs[0]!.blocked
    return { f, id, owner, blockedOf }
  }

  test('a jump of today: split-jump', async () => {
    expect(await (await priced(60_000n)).blockedOf()).toBe('split-jump')
  })

  test('a counted split of today and a price from before it: price-old-terms', async () => {
    const s = await priced(120_000n)
    await s.owner(FRIDAY)
    expect(await s.blockedOf()).toBe('price-old-terms')
  })

  type Priced = Awaited<ReturnType<typeof priced>>
  test.each<[string, (s: Priced) => Promise<unknown>]>([
    ['a cancelled day', (s) => s.f.repos.ibDayCancelRepo.put(s.id, FRIDAY, { cause: 'pause' })],
    ['a split the provider reported that is not recorded', (s) => s.f.repos.priceSplitPendingRepo.put([{ ticker: 'TQQQ', effectiveOn: FRIDAY, numerator: 2, denominator: 1, quiet: false }])],
    ['a split the calendar lists', (s) => s.f.repos.splitCalendarRepo.applyAnswer('nasdaq', FRIDAY, [{ symbol: 'TQQQ', effectiveOn: FRIDAY, numerator: 2, denominator: 1, ratioText: '2 : 1' }])],
  ])('where the run page gives another reason first, the row names none: %s', async (_, first) => {
    const s = await priced(60_000n)
    await first(s)
    expect(await s.blockedOf()).toBeNull()
  })

  test('after the close the order day is the next one, which today\'s price does not block: null', async () => {
    const MONDAY = '2026-11-30'
    expect(await (await priced(60_000n)).blockedOf(MONDAY)).toBeNull()
    const old = await priced(120_000n)
    await old.owner(FRIDAY)
    expect(await old.blockedOf(MONDAY)).toBeNull()
  })

  test('a paused run, a pair of splits to merge and an ordinary price: null', async () => {
    const paused = await priced(60_000n)
    await paused.f.repos.ibRunRepo.updateStatus(paused.id, 'paused')
    expect(await paused.blockedOf()).toBeNull()
    const merge = await priced(60_000n)
    await merge.owner('2026-11-25')
    await merge.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: FRIDAY, numerator: 2, denominator: 1 }, [])
    expect(await merge.blockedOf()).toBeNull()
    expect(await (await priced(120_000n)).blockedOf()).toBeNull()
  })
})
