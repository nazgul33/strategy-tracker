import { describe, test, expect } from 'bun:test'
import { defaultIbSettings, ibPlan, ibReplay, type IbRef } from '@st/strategies/infinite-buying'
import type { IbParts } from '../src/domain/ib/load'
import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbHoldRow, IbRefPriceRow, IbRunRow } from '../src/domain/ib/repo-types'
import { orderDay, type NyNow } from '../src/domain/ib/order-day'
import { sliceOf } from '../src/domain/ib/slice'
import type { IbAssumedSplitView } from '../src/domain/ib/split-views'
import { buildIbDetail, buildIbSummary, cycleViews, planFor, planView } from '../src/domain/ib/view'
import type { PriceSplitRow } from '../src/domain/repo-types'
import { NO_ASSUMED } from './ib-assumed-fixture'
import { storedDayOfOrders } from './ib-fakes'
import { nyNow } from './ny-now-fixture'

const run = (over: Partial<IbRunRow> = {}): IbRunRow => ({
  id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', pauseCause: null, createdAt: 'x',
  ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, assumeFrom: null, closedOn: null, ...over,
})
const cycle = (over: Partial<IbCycleRow> = {}): IbCycleRow => ({
  id: 1, runId: 1, seq: 1, startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0,
  openFillId: 0, createdAt: 'x', ...over,
})
let seq = 0
const fill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string): IbFillRow =>
  ({ id: ++seq, runId: 1, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null, dayPart: 'close', createdAt: 'x' })
/** `assumeBefore`: the order day the test reads the parts on. */
const parts = (over: Partial<IbParts> = {}, assumeBefore = '2026-12-07'): IbParts => ({
  run: run(), cycles: [cycle()], fills: [], corrections: [], holds: [], closes: [{ date: '2026-12-04', close: 100_000n, high: null }], priceSplits: [],
  plans: [], cancelled: [], settled: [], assumeBefore, bars: [], ...over,
})
const MON_AM: NyNow = nyNow('2026-12-07', '10:00')
const stored = (price: bigint, source: IbRefPriceRow['source'] = 'premarket', date = '2026-12-07'): IbRefPriceRow => ({ ticker: 'TQQQ', tradeDate: date, price, source, pricedAt: null })

function detail(p: IbParts, now: NyNow, storedRef: IbRefPriceRow | null) {
  const latest = p.cycles.at(-1)!
  const morning = ibReplay({ ...sliceOf(p, latest), target: orderDay(now) })
  return buildIbDetail({ parts: p, cycle: latest, morning, storedRef, now, waitingCount: 0, expectedSplit: null, splitBlock: null, stored: { rows: [], cancel: null } })
}

describe('plan', () => {
  test('a stored reference price makes the plan final', () => {
    const p = parts()
    const d = detail(p, MON_AM, stored(100_000n))
    const m = ibReplay({ ...sliceOf(p, p.cycles[0]!), target: '2026-12-07' })
    const ref: IbRef = { price: 100_000n, source: 'premarket' }
    const expected = ibPlan(m, { cycle: sliceOf(p, p.cycles[0]!).cycle, ref, shaping: p.run, costPpm: 0 })
    expect(d.plan).toMatchObject({ date: '2026-12-07', provisional: false, blocked: null, kind: 'first-buy', ref })
    expect(d.plan.orders).toEqual(expected.orders)
    expect(d.plan.explain).toEqual(expected.explain)
    expect(d.plan.orders[0]).toMatchObject({ kind: 'main', price: 110_000n, shares: 9 })
    expect(d.plan.budgetCents).toBe(10_000)
    expect(d.plan.buyAmountCents).toBe(expected.buyAmountCents)
  })
  test('a run with no price of today has no orders, but keeps its star price and books', () => {
    const p = parts({
      fills: [fill('buy', 10, 100_000n, '2026-12-07')], closes: [{ date: '2026-12-04', close: 100_000n, high: null }, { date: '2026-12-07', close: 100_000n, high: null }],
    }, '2026-12-08')
    const morning = ibReplay({ ...sliceOf(p, p.cycles[0]!), target: '2026-12-08' })
    const plan = planFor(p, p.cycles[0]!, morning, { storedRef: null, date: '2026-12-08', expectedSplit: null, splitBlock: null, assumed: null })
    expect(plan).toMatchObject({ blocked: 'no-price', orders: [], ref: null, provisional: false, buyAmountCents: 0, starPrice: 113_500n, shares: 10, avg: 100_000n })
  })
  test('a missing close is named before a missing price', () => {
    const p = parts({ closes: [] })
    const morning = ibReplay({ ...sliceOf(p, p.cycles[0]!), target: '2026-12-07' })
    expect(planFor(p, p.cycles[0]!, morning, { storedRef: null, date: '2026-12-07', expectedSplit: null, splitBlock: null, assumed: null }).blocked).toBe('no-close')
  })
  test('no stored close blocks the plan, and nothing throws', () => {
    const d = detail(parts({ closes: [] }), MON_AM, null)
    expect(d.plan).toMatchObject({ blocked: 'no-close', orders: [], lastClose: null, kind: 'first-buy', mode: 'normal', shares: 0, avg: null, cashCents: 200_000, t: '0.000', date: '2026-12-07' })
    expect(d.plan.warnings).toContain('missing-close')
    expect(d.lastClose).toBeNull()
    expect(d.books).toMatchObject({ shares: 0, avg: null, cashCents: 200_000, surplusCents: 0, evalCents: null, valueCents: null, runFeesCents: 0 })
  })
  test('a paused or closed run is blocked', () => {
    expect(detail(parts({ run: run({ status: 'paused' }) }), MON_AM, null).plan).toMatchObject({ blocked: 'paused', orders: [] })
    expect(detail(parts({ run: run({ status: 'closed' }) }), MON_AM, null).plan.blocked).toBe('paused')
  })
  test('a held morning is blocked', () => {
    const holds: IbHoldRow[] = [{ id: 1, runId: 1, fromDate: '2026-12-07', toDate: null, reason: 'owner' }]
    const d = detail(parts({ holds }), MON_AM, null)
    expect(d.plan).toMatchObject({ blocked: 'paused', kind: 'held', orders: [] })
  })
  test('a cycle that cannot be followed is blocked for funds', () => {
    const f = [fill('buy', 9, 110_000n, '2026-12-07'), fill('sell', 9, 120_000n, '2026-12-08')]
    const d = detail(parts({ fills: f }, '2026-12-10'), nyNow('2026-12-10', '10:00'), null)
    expect(d.plan).toMatchObject({ blocked: 'no-funds', kind: 'cycle-ended', orders: [], date: '2026-12-10', shares: 0 })
  })
  test('an ended cycle that is waiting for a split answer is unsettled; without the wait it is blocked for funds', () => {
    const p = parts({ fills: [fill('buy', 9, 110_000n, '2026-12-07'), fill('sell', 9, 120_000n, '2026-12-08')] }, '2026-12-10')
    const latest = p.cycles[0]!
    const morning = ibReplay({ ...sliceOf(p, latest), target: '2026-12-10' })
    const input = { run: p.run, cycle: latest, morning, storedRef: stored(100_000n, 'premarket', '2026-12-10'), ...NO_ASSUMED }
    expect(planView({ ...input, waiting: true })).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended', orders: [], shares: 0 })
    expect(planView({ ...input, waiting: false }).blocked).toBe('no-funds')
    expect(planView(input).blocked).toBe('no-funds')
    const now: NyNow = nyNow('2026-12-10', '10:00')
    expect(buildIbDetail({ parts: p, cycle: latest, morning, storedRef: null, now, waiting: true, waitingCount: 0, expectedSplit: null, splitBlock: null, stored: { rows: [], cancel: null } }).plan.blocked).toBe('unsettled')
    expect(buildIbDetail({ parts: p, cycle: latest, morning, storedRef: null, now, waitingCount: 0, expectedSplit: null, splitBlock: null, stored: { rows: [], cancel: null } }).plan.blocked).toBe('no-funds')
  })
  test('waiting changes nothing on a morning that is not an ended cycle, and a paused run stays paused', () => {
    const p = parts()
    const latest = p.cycles[0]!
    const morning = ibReplay({ ...sliceOf(p, latest), target: '2026-12-07' })
    expect(planView({ run: p.run, cycle: latest, morning, storedRef: stored(100_000n), waiting: true, ...NO_ASSUMED })).toMatchObject({ blocked: null, kind: 'first-buy' })
    const ended = parts({ run: run({ status: 'paused' }), fills: [fill('buy', 9, 110_000n, '2026-12-07'), fill('sell', 9, 120_000n, '2026-12-08')] }, '2026-12-10')
    const endedMorning = ibReplay({ ...sliceOf(ended, latest), target: '2026-12-10' })
    expect(planView({ run: ended.run, cycle: latest, morning: endedMorning, storedRef: null, waiting: true, ...NO_ASSUMED }).blocked).toBe('paused')
  })
  test('the plan carries the assumed splits, also when blocked', () => {
    const assumedSplits: IbAssumedSplitView[] = [
      { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 0, avgBefore: null, shares: 0, avg: null },
    ]
    const latest = cycle()
    const morningOf = (p: IbParts, target: string) => ibReplay({ ...sliceOf(p, latest), target })
    const open = { cycle: latest, morning: morningOf(parts(), '2026-12-07'), storedRef: stored(100_000n), ...NO_ASSUMED, assumedSplits }
    expect(planView({ run: run(), ...open })).toMatchObject({ blocked: null, assumedSplits })
    expect(planView({ run: run({ status: 'paused' }), ...open })).toMatchObject({ blocked: 'paused', assumedSplits })
    expect(planView({ run: run(), ...open, morning: morningOf(parts({ closes: [] }), '2026-12-07'), storedRef: null })).toMatchObject({ blocked: 'no-close', assumedSplits })
    const ended = morningOf(parts({ fills: [fill('buy', 9, 110_000n, '2026-12-07'), fill('sell', 9, 120_000n, '2026-12-08')] }, '2026-12-10'), '2026-12-10')
    expect(planView({ run: run(), ...open, morning: ended })).toMatchObject({ blocked: 'no-funds', assumedSplits })
    expect(planView({ run: run(), ...open, morning: ended, waiting: true })).toMatchObject({ blocked: 'unsettled', assumedSplits })
    expect(planView({ run: run(), cycle: latest, morning: open.morning, storedRef: null, ...NO_ASSUMED }).assumedSplits).toEqual([])
  })
})

describe('books', () => {
  test('count a fill dated on the order day; the plan position does not', () => {
    const d = detail(parts({ fills: [fill('buy', 9, 110_000n, '2026-12-07')] }), MON_AM, null)
    expect(d.books).toMatchObject({ shares: 9, avg: 110_000n, cashCents: 200_000 - 9_900, evalCents: 9_000, valueCents: 9_000 + 200_000 - 9_900 })
    expect(d.plan).toMatchObject({ shares: 0, avg: null, cashCents: 200_000, kind: 'first-buy' })
  })
  test('the run fees add every fill of the run', () => {
    const f = [{ ...fill('buy', 9, 110_000n, '2026-12-07'), fee: 7 }, { ...fill('sell', 9, 120_000n, '2026-12-08'), fee: 5 }]
    const c1 = cycle({ id: 1 })
    const c2 = cycle({ id: 2, seq: 2, startDate: '2026-12-09', openFillId: f[1]!.id })
    const d = detail(parts({ fills: [...f, { ...fill('buy', 1, 100_000n, '2026-12-09'), fee: 3 }], cycles: [c1, c2] }, '2026-12-10'), nyNow('2026-12-10', '10:00'), null)
    expect(d.books.runFeesCents).toBe(15)
    expect(d.cycle.seq).toBe(2)
  })
  test('the run fees count the assumed fills that count, next to the booked fills of every cycle', () => {
    // Cycle 1 paid 7 and 5 cents. Cycle 2 has no booked fill: on 12-09 a buy of 9 at $11.00 or less was sent and the day closed at $10.50.
    const f = [{ ...fill('buy', 9, 110_000n, '2026-12-07'), fee: 7 }, { ...fill('sell', 9, 120_000n, '2026-12-08'), fee: 5 }]
    const cycles = [cycle({ id: 1 }), cycle({ id: 2, seq: 2, startDate: '2026-12-09', openFillId: f[1]!.id, costPpm: 1000 })]
    const planned = (shares: number): IbParts['plans'] =>
      [storedDayOfOrders('2026-12-09', [{ side: 'buy', type: 'loc', kind: 'main', price: 110_000n, shares, remarks: [] }], 2)]
    const closes = [{ date: '2026-12-09', close: 105_000n, high: null }]
    const p = parts({ run: run({ assumeFrom: '2026-12-09' }), fills: f, cycles, plans: planned(9), closes }, '2026-12-10')
    const THU_AM: NyNow = nyNow('2026-12-10', '10:00')
    const d = detail(p, THU_AM, null)
    expect(d.books).toMatchObject({ shares: 9, runFeesCents: 7 + 5 + 9 })
    expect(d.cycle).toMatchObject({ seq: 2, feesCents: 9 })
    // A buy the pool cannot pay is a misfit: its fee is in no figure.
    const misfit = detail({ ...p, plans: planned(400_000) }, THU_AM, null)
    expect(misfit.books).toMatchObject({ shares: 0, runFeesCents: 12 })
    expect(misfit.cycle.feesCents).toBe(0)
    expect(detail({ ...p, run: run() }, THU_AM, null).books.runFeesCents).toBe(12)
  })
  test('the run\'s books include the assumed fill', () => {
    // 12-07: a buy of 9 at $11.00 or less was sent and the day closed at $10.50; the fee rate is 0.1%.
    const plans: IbParts['plans'] = [
      storedDayOfOrders('2026-12-07', [{ side: 'buy', type: 'loc', kind: 'main', price: 110_000n, shares: 9, remarks: [] }]),
    ]
    const closes = [{ date: '2026-12-04', close: 100_000n, high: null }, { date: '2026-12-07', close: 105_000n, high: null }]
    const p = parts({ run: run({ assumeFrom: '2026-12-07' }), cycles: [cycle({ costPpm: 1000 })], plans, closes }, '2026-12-08')
    const TUE_AM: NyNow = nyNow('2026-12-08', '10:00')
    const d = detail(p, TUE_AM, null)
    expect(d.books).toMatchObject({ shares: 9, avg: 105_000n, cashCents: 200_000 - 9_450 - 9, evalCents: 9_450, valueCents: 200_000 - 9 })
    expect(d.plan).toMatchObject({ shares: 9, avg: 105_000n, cashCents: 190_541, kind: 'first-half', t: '0.946' })
    expect(d.cycle.feesCents).toBe(9)
    const morning = ibReplay({ ...sliceOf(p, p.cycles[0]!), target: '2026-12-08' })
    expect(buildIbSummary({ parts: p, cycle: p.cycles[0]!, morning, waitingCount: 0 })).toMatchObject({ kind: 'first-half', shares: 9, cashCents: 190_541, valueCents: 199_991 })
    // The same day read on its own morning, or by a run that assumes nothing, counts no fill.
    expect(detail({ ...p, assumeBefore: '2026-12-07' }, MON_AM, null).books).toMatchObject({ shares: 0, cashCents: 200_000 })
    expect(detail({ ...p, run: run() }, TUE_AM, null).books).toMatchObject({ shares: 0, cashCents: 200_000 })
  })
})

describe('books over a recorded split', () => {
  const split = (source: PriceSplitRow['source']): PriceSplitRow =>
    ({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, source, recordedAt: 'x' })
  const bought = () => [fill('buy', 10, 100_000n, '2026-12-07')]
  const WED_AM: NyNow = nyNow('2026-12-09', '10:00')
  test('values the holding at the stored close after an assumed split', () => {
    const closes = [{ date: '2026-12-07', close: 50_000n, high: null }, { date: '2026-12-08', close: 52_000n, high: null }]
    const d = detail(parts({ fills: bought(), closes, priceSplits: [split('provider')] }, '2026-12-09'), WED_AM, null)
    expect(d.books).toMatchObject({ shares: 20, avg: 50_000n, cashCents: 190_000, evalCents: 10_400, valueCents: 200_400 })
    expect(d.plan).toMatchObject({ shares: 20, avg: 50_000n, lastClose: 52_000n })
    expect(d.lastClose).toEqual({ date: '2026-12-08', close: 52_000n })
  })
  test('the detail\'s plan lists the assumed split with the books of the split morning', () => {
    const p = parts({ fills: bought(), closes: [{ date: '2026-12-07', close: 50_000n, high: null }], priceSplits: [split('owner')] }, '2026-12-09')
    const assumed: IbAssumedSplitView = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'owner', sharesBefore: 10, avgBefore: 100_000n, shares: 20, avg: 50_000n }
    expect(detail(p, WED_AM, null).plan.assumedSplits).toEqual([assumed])
    expect(detail({ ...p, run: run({ status: 'paused' }) }, WED_AM, null).plan).toMatchObject({ blocked: 'paused', assumedSplits: [assumed] })
    expect(detail(parts({ fills: bought() }, '2026-12-09'), WED_AM, null).plan.assumedSplits).toEqual([])
  })
  test('an owner\'s split divides a newest close dated before the split day', () => {
    const p = parts({ fills: bought(), closes: [{ date: '2026-12-07', close: 104_000n, high: null }], priceSplits: [split('owner')] }, '2026-12-08')
    expect(detail(p, nyNow('2026-12-08', '10:00'), null).books).toMatchObject({ shares: 20, evalCents: 10_400, valueCents: 200_400 })
  })
  test('a denied split values the old share count at the close read through the adjustment', () => {
    const none: IbCorrectionRow = {
      id: 1, runId: 1, kind: 'none', effectiveOn: '2026-12-08', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null, createdAt: 'x',
    }
    const p = parts({ fills: bought(), corrections: [none], closes: [{ date: '2026-12-07', close: 52_000n, high: null }], priceSplits: [split('provider')] }, '2026-12-08')
    const d = detail(p, nyNow('2026-12-08', '10:00'), null)
    expect(d.books).toMatchObject({ shares: 10, avg: 100_000n, evalCents: 10_400, valueCents: 200_400 })
    expect(d.plan).toMatchObject({ shares: 10, lastClose: 104_000n, assumedSplits: [] })
    const s = buildIbSummary({ parts: p, cycle: p.cycles[0]!, morning: ibReplay({ ...sliceOf(p, p.cycles[0]!), target: '2026-12-08' }), waitingCount: 0 })
    expect(s).toMatchObject({ shares: 10, valueCents: 200_400 })
  })
})

describe('split hold', () => {
  const hold: IbHoldRow = { id: 1, runId: 1, fromDate: '2026-12-09', toDate: null, reason: 'split-suspected' }
  const held = (closes: { date: string; close: bigint }[]) =>
    parts({ run: run({ status: 'paused', holdReason: 'split-suspected' }), holds: [hold], closes: closes.map((c) => ({ ...c, high: null })) }, '2026-12-09')
  const now: NyNow = nyNow('2026-12-09', '10:00')
  test('suggests the ratio the two closes before the hold imply', () => {
    const d = detail(held([{ date: '2026-12-07', close: 100_000n }, { date: '2026-12-08', close: 50_000n }]), now, null)
    expect(d.splitHold).toEqual({ prevDate: '2026-12-07', prevClose: 100_000n, lastDate: '2026-12-08', lastClose: 50_000n, suggested: { ratioNum: 2, ratioDen: 1 }, trigger: null, splitOn: '2026-12-08' })
    expect(d.run.holdReason).toBe('split-suspected')
  })
  test('a missing close leaves the suggestion empty', () => {
    const d = detail(held([{ date: '2026-12-08', close: 50_000n }]), now, null)
    expect(d.splitHold).toEqual({ prevDate: '2026-12-07', prevClose: null, lastDate: '2026-12-08', lastClose: 50_000n, suggested: null, trigger: null, splitOn: '2026-12-08' })
  })
  test('there is none without a hold reason', () => {
    expect(detail(parts(), MON_AM, null).splitHold).toBeNull()
  })
})

describe('cycleViews', () => {
  test('an ended cycle has its last fill date and realized profit; the latest has no end', () => {
    const f = [fill('buy', 9, 110_000n, '2026-12-07'), fill('sell', 9, 120_000n, '2026-12-08')]
    const c2 = cycle({ id: 2, seq: 2, startDate: '2026-12-09', surplusCents: 900, openFillId: f[1]!.id })
    const v = cycleViews(parts({ fills: f, cycles: [cycle(), c2] }, '2026-12-09'))
    expect(v).toHaveLength(2)
    expect(v[0]).toMatchObject({ seq: 1, endDate: '2026-12-08', realizedCents: 900, feesCents: 0, ended: true, costPpm: 0, poolCents: 200_000 })
    expect(v[1]).toMatchObject({ seq: 2, endDate: null, realizedCents: 0, ended: false, surplusCents: 900 })
  })

  const split = (effectiveOn: string, numerator: number, denominator: number, source: PriceSplitRow['source'] = 'provider'): PriceSplitRow =>
    ({ ticker: 'TQQQ', effectiveOn, numerator, denominator, source, recordedAt: 'x' })
  // Cycle 1 bought on 2026-12-07 and sold out on 12-08; cycle 2 runs from 12-09.
  const twoCycles = (over: Partial<IbParts>): IbParts => {
    const f = [fill('buy', 9, 110_000n, '2026-12-07'), fill('sell', 9, 120_000n, '2026-12-08')]
    return parts({ fills: f, cycles: [cycle(), cycle({ id: 2, seq: 2, startDate: '2026-12-09', surplusCents: 900, openFillId: f[1]!.id })], ...over }, '2026-12-09')
  }

  test('an ended cycle lists the splits recorded after its last fill; the open cycle lists none', () => {
    // Not in date order, one of them the owner's. The two dated on or before the last fill are not later ones.
    const priceSplits = [split('2026-12-15', 1, 10, 'owner'), split('2026-12-08', 3, 1), split('2026-12-09', 2, 1), split('2026-12-01', 5, 1)]
    const v = cycleViews(twoCycles({ priceSplits }))
    expect(v[0]!.laterSplits).toEqual([{ effectiveOn: '2026-12-09', ratioNum: 2, ratioDen: 1, afterClose: false }, { effectiveOn: '2026-12-15', ratioNum: 1, ratioDen: 10, afterClose: false }])
    expect(v[1]!.laterSplits).toEqual([])
    expect(cycleViews(twoCycles({}))[0]!.laterSplits).toEqual([])
  })

  test('an ended cycle\'s view is the same whatever closes are stored', () => {
    const priceSplits = [split('2026-12-10', 2, 1)]
    const closes = [{ date: '2026-12-04', close: 50_000n }, { date: '2026-12-07', close: 55_000n }, { date: '2026-12-08', close: 60_000n }, { date: '2026-12-09', close: 61_000n }]
      .map((c) => ({ ...c, high: null }))
    const bare = twoCycles({ priceSplits, closes: [] })
    const [ended] = cycleViews(bare)
    expect(cycleViews({ ...bare, closes })[0]).toEqual(ended!)
    expect(ended).toMatchObject({
      seq: 1, ended: true, endDate: '2026-12-08', realizedCents: 900, feesCents: 0, laterSplits: [{ effectiveOn: '2026-12-10', ratioNum: 2, ratioDen: 1 }],
    })
  })
})

describe('summary', () => {
  test('carries the run, the cycle, the morning and the books', () => {
    const p = parts({ fills: [fill('buy', 9, 110_000n, '2026-12-07')] }, '2026-12-08')
    const latest = p.cycles[0]!
    const morning = ibReplay({ ...sliceOf(p, latest), target: '2026-12-08' })
    const s = buildIbSummary({ parts: p, cycle: latest, morning, waitingCount: 0 })
    expect(s).toMatchObject({ id: 1, cycleSeq: 1, kind: 'first-half', reverseDay: 0, t: '0.990', shares: 9, cashCents: 190_100, surplusCents: 0, valueCents: 9_000 + 190_100 })
  })
})
