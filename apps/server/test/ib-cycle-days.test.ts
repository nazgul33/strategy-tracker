import { describe, expect, test } from 'bun:test'
import { defaultIbSettings, type IbDayKind } from '@st/strategies/infinite-buying'
import { cycleDates, cycleList, headOf } from '../src/domain/ib/cycle-days'
import { ensureCycle } from '../src/domain/ib/cycles'
import { wire } from '../src/domain/ib/day-log'
import { loadIbParts, type IbParts } from '../src/domain/ib/load'
import { backfillDayPlans } from '../src/domain/ib/plan-backfill'
import type { IbLogKind } from '../src/domain/ib/repo-types'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, assumedSetup, latestCycle } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'
import { cycleDaysOf, insertLogRow } from './ib-plan-fixture'

const D1 = '2026-12-07'
const D2 = '2026-12-08'
const D3 = '2026-12-09'
const D4 = '2026-12-10'
const D5 = '2026-12-11'

interface State { kind?: IbDayKind; reverseDay?: number; t?: string; ref?: [bigint, 'premarket' | 'last-close']; lastClose?: bigint; cycleSeq: number }

/**
 * Cycle 1 from D1: a 9-share buy at $11.00 on D1 and a sell-out at $12.00 on D2; cycle 2 from D3 (pool 2000.00, surplus 9.00): a buy of 2 at $38.10
 * on D4 with no log row. Rows: D1 morning 04:30, resend 11:00 and a later provisional; D2 morning (reverse, T 10.001); D3 morning; D5 morning.
 */
async function twoCycles() {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ticker: 'TQQQ', name: 'ib', costPpm: 0, startDate: D1 })
  const fill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string) =>
    f.repos.ibFillRepo.insert({ runId, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
  const log = (day: string, kind: IbLogKind, hhmm: string, s: State) => insertLogRow(f.repos, {
    runId, tradeDate: day, kind, engineVersion: 4, ordersJson: '[]', explainJson: '[]', at: nyAt(day, hhmm),
    stateJson: wire({ kind: s.kind, reverseDay: s.reverseDay, t: s.t, ref: s.ref && { price: s.ref[0], source: s.ref[1] }, lastClose: s.lastClose, cycleSeq: s.cycleSeq }),
  })
  await fill('buy', 9, 110_000n, D1)
  await fill('sell', 9, 120_000n, D2)
  const ids = {
    morning: await log(D1, 'morning', '04:30', { kind: 'first-buy', reverseDay: 0, t: '0.000', ref: [110_000n, 'premarket'], lastClose: 109_000n, cycleSeq: 1 }),
    resend: await log(D1, 'resend', '11:00', { kind: 'first-buy', reverseDay: 0, t: '0.000', ref: [110_500n, 'last-close'], lastClose: 109_000n, cycleSeq: 1 }),
    provisional: await log(D1, 'provisional', '13:00', { kind: 'first-half', cycleSeq: 1 }),
    d2: await log(D2, 'morning', '04:30', { kind: 'reverse', reverseDay: 4, t: '10.001', ref: [115_000n, 'premarket'], lastClose: 111_000n, cycleSeq: 1 }),
    d3: await log(D3, 'morning', '04:30', { kind: 'first-buy', reverseDay: 0, t: '9.412', ref: [121_000n, 'premarket'], lastClose: 120_000n, cycleSeq: 2 }),
    d5: await log(D5, 'morning', '04:30', { kind: 'first-half', reverseDay: 0, t: '1.000', ref: [385_000n, 'premarket'], lastClose: 380_000n, cycleSeq: 2 }),
  }
  await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, D4)
  await fill('buy', 2, 381_000n, D4)
  const partsAt = async (orderDay: string): Promise<IbParts> => loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, orderDay)
  const days = (parts: IbParts, cycle: IbParts['cycles'][number], lights?: Parameters<typeof cycleDaysOf>[4]) => cycleDaysOf(f.repos, runId, parts, cycle, lights)
  return { f, runId, ids, partsAt, fill, log, days, lights: () => f.repos.ibDayLogRepo.listLight(runId) }
}

describe('headOf', () => {
  test('the newest sent row wins over a later provisional or skipped row; else the newest row; null for none', () => {
    const r = (id: number, kind: IbLogKind) => ({ id, kind })
    expect(headOf([r(1, 'morning'), r(2, 'resend'), r(3, 'provisional'), r(4, 'skipped')])).toEqual(r(2, 'resend'))
    expect(headOf([r(7, 'resend'), r(5, 'morning')])).toEqual(r(7, 'resend'))
    expect(headOf([r(1, 'provisional'), r(3, 'paused'), r(2, 'skipped')])).toEqual(r(3, 'paused'))
    expect(headOf([])).toBeNull()
  })
})

describe('the days of a cycle', () => {
  test('a day with a morning at 04:30, a resend at 11:00 and a provisional row: head resend, sent the two parts of 04:30, the reference theirs', async () => {
    const s = await twoCycles()
    const parts = await s.partsAt(D5)
    const day = (await s.days(parts, parts.cycles[0]!)).find((d) => d.date === D1)!
    const part = (name: 'limit' | 'close') => ({ part: name, at: nyAt(D1, '04:30'), price: 110_000n, source: 'premarket' as const })
    expect(day).toMatchObject({
      cycleSeq: 1, headKind: 'resend', kind: 'first-buy', reverseDay: 0, t: '0.000', refPrice: 110_000n, refSource: 'premarket', cancelled: false,
      sent: [part('limit'), part('close')],
    })
  })

  test('the days of a cycle: its rows\' dates and its fills\' dates, newest first; a row dated in cycle 2 is not in cycle 1', async () => {
    const s = await twoCycles()
    const parts = await s.partsAt(D5)
    const lights = await s.lights()
    expect(cycleDates(parts, lights, parts.cycles[0]!)).toEqual([D1, D2])
    expect(cycleDates(parts, lights, parts.cycles[1]!)).toEqual([D3, D4, D5])
    expect((await s.days(parts, parts.cycles[0]!)).map((d) => d.date)).toEqual([D2, D1])
    expect((await s.days(parts, parts.cycles[1]!)).map((d) => d.date)).toEqual([D5, D4, D3])
  })

  test('a day with a fill and no row: no head, kind, t and ref null, filled.booked { bought: 2, sold: 0 }, its books', async () => {
    const s = await twoCycles()
    const parts = await s.partsAt(D5)
    const day = (await s.days(parts, parts.cycles[1]!)).find((d) => d.date === D4)!
    expect(day).toMatchObject({
      cycleSeq: 2, headKind: null, kind: null, reverseDay: null, t: null, refPrice: null, refSource: null, sent: [], cancelled: false,
      filled: { booked: { bought: 2, sold: 0 }, assumed: null, flag: null, early: null, notCountedYet: false, orderDay: false },
    })
  })

  const UNREADABLE = {
    tradeDate: '2026-12-14', kind: 'morning', engineVersion: 4, ordersJson: '[]', explainJson: '[]', stateJson: 'not json', at: nyAt('2026-12-14', '04:30'),
  } as const

  test('an unreadable head state on a row left without parts (a failed backfill): kind, t, ref null, the day listed, nothing sent', async () => {
    const s = await twoCycles()
    await insertLogRow(s.f.repos, { runId: s.runId, ...UNREADABLE })
    const parts = await s.partsAt('2026-12-15')
    const day = (await s.days(parts, parts.cycles[1]!))[0]!
    expect(day).toMatchObject({ date: '2026-12-14', headKind: 'morning', kind: null, reverseDay: null, t: null, refPrice: null, refSource: null })
    // A row alone, with no stored part, says nothing about what was sent.
    expect(day.sent).toEqual([])
  })

  test('an unreadable head state with the parts the backfill gives it: both moments, no prices', async () => {
    const s = await twoCycles()
    await insertLogRow(s.f.repos, { runId: s.runId, ...UNREADABLE })
    await backfillDayPlans(s.f.repos, () => {})
    const parts = await s.partsAt('2026-12-15')
    const day = (await s.days(parts, parts.cycles[1]!))[0]!
    const at = nyAt('2026-12-14', '04:30')
    expect(day).toMatchObject({ date: '2026-12-14', headKind: 'morning', kind: null, t: null, refPrice: null, refSource: null })
    expect(day.sent).toEqual([{ part: 'limit', at, price: null, source: null }, { part: 'close', at, price: null, source: null }])
  })

  test('books are the next morning\'s: a buy of 2 at 38.10 dated d shows 2 shares on d, avg 38.10', async () => {
    const s = await twoCycles()
    const parts = await s.partsAt(D5)
    const days = await s.days(parts, parts.cycles[1]!)
    // Cycle 2: pool 2000.00 less 2 x 38.10 = 1923.80.
    expect(days.map((d) => [d.date, d.shares, d.avg, d.cashCents])).toEqual([[D5, 2, 381_000n, 192_380], [D4, 2, 381_000n, 192_380], [D3, 0, null, 200_000]])
    // Cycle 1: 9 x 11.00 = 99.00 out on D1, the sell-out of 9 at 12.00 brings 108.00 back on D2.
    const first = await s.days(parts, parts.cycles[0]!)
    expect(first.map((d) => [d.date, d.shares, d.avg, d.cashCents])).toEqual([[D2, 0, null, 200_900], [D1, 9, 110_000n, 190_100]])
  })

  test('ended cycle: the close is the next trading day\'s head lastClose; empty when that day has no row', async () => {
    const s = await twoCycles()
    const parts = await s.partsAt(D5)
    const lights = await s.lights()
    // D1's close is the lastClose of D2's row; D2's is the lastClose of D3's row, a row of cycle 2.
    expect((await s.days(parts, parts.cycles[0]!, lights)).map((d) => [d.date, d.close])).toEqual([[D2, 120_000n], [D1, 111_000n]])
    const without = lights.filter((l) => l.tradeDate !== D3)
    expect((await s.days(parts, parts.cycles[0]!, without)).map((d) => [d.date, d.close])).toEqual([[D2, null], [D1, 111_000n]])
  })

  test('ended cycle: rewriting priceHistory changes nothing of cycleDays (no read of parts.closes)', async () => {
    const s = await twoCycles()
    for (const d of [D1, D2]) await s.f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate: d, close: 999_000n, high: 1_000_000n })
    const parts = await s.partsAt(D5)
    const lights = await s.lights()
    const cycle = parts.cycles[0]!
    expect(parts.closes.length).toBeGreaterThan(0)
    const days = await s.days(parts, cycle, lights)
    expect(days.map((d) => d.close)).toEqual([120_000n, 111_000n])
    expect(await s.days({ ...parts, closes: [] }, cycle, lights)).toEqual(days)
  })

  test('cycleList: newest first, days counted, highestT the greatest head t as thousandths (9.412 under 10.001), reverseDays the heads of kind reverse, null highestT for no head', async () => {
    const s = await twoCycles()
    const parts = await s.partsAt(D5)
    const list = cycleList(parts, await s.lights())
    expect(list.map((c) => [c.seq, c.days, c.highestT, c.reverseDays])).toEqual([[2, 3, '9.412', 0], [1, 2, '10.001', 1]])
    expect(list[1]).toMatchObject({ startDate: D1, endDate: D2, ended: true, realizedCents: 900 })
    expect(list[0]).toMatchObject({ startDate: D3, endDate: null, ended: false })
    // A cycle with no head has no T.
    const bare = await twoCycles()
    expect(cycleList(await bare.partsAt(D5), []).map((c) => [c.days, c.highestT, c.reverseDays])).toEqual([[1, null, 0], [2, null, 0]])
  })
})

describe('the latest cycle', () => {
  test('the close is the stored one in the day\'s own basis (a 2-for-1 recorded after the day: 26.05 stored, 52.10 shown)', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 500_000n, '2026-12-01')
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 260_500n, 262_000n)
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: '2026-12-09', numerator: 2, denominator: 1 }, [])
    const parts = await s.partsAt('2026-12-10')
    const days = await cycleDaysOf(s.f.repos, s.runId, parts, latestCycle(parts))
    expect(days.find((d) => d.date === A_DAY)!.close).toBe(521_000n)
    // A day with no stored close has none.
    expect(days.find((d) => d.date === '2026-12-01')!.close).toBeNull()
  })

  test('an open assumed day has filled.assumed (filledOf of its view) and its flag; the day not counted yet has notCountedYet', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    await s.sent(A_NEXT, DAY_ORDERS)
    const parts = await s.partsAt('2026-12-09')
    const days = await cycleDaysOf(s.f.repos, s.runId, parts, latestCycle(parts))
    expect(days.map((d) => d.date)).toEqual([A_NEXT, A_DAY, '2026-12-01'])
    const [next, day, first] = days
    // Monday's main order of 12 shares fills at the close; its take-profit is not reached by any stored price.
    expect(day!.filled).toEqual({ booked: null, assumed: { bought: 12, sold: 0, takeProfit: { outcome: 'uncertain' } }, flag: null, early: null, notCountedYet: false, orderDay: false })
    expect(next!.filled).toEqual({ booked: null, assumed: null, flag: null, early: null, notCountedYet: true, orderDay: false })
    expect(first!.filled.booked).toEqual({ bought: 100, sold: 0 })
    // The books of Tuesday morning count the assumed buy: 100 at 31.50 and 12 at 31.02 with its fee of 0.26: 10000.00 - 3150.00 - 372.24 - 0.26.
    expect([day!.shares, day!.cashCents]).toEqual([112, 647_750])
  })

  test('a day the app cannot judge carries its flag', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent('2026-12-03', DAY_ORDERS)
    const parts = await s.partsAt(A_NEXT)
    const day = (await cycleDaysOf(s.f.repos, s.runId, parts, latestCycle(parts))).find((d) => d.date === '2026-12-03')!
    expect(day.filled).toEqual({ booked: null, assumed: { bought: 0, sold: 0, takeProfit: null }, flag: 'no-close', early: null, notCountedYet: false, orderDay: false })
  })
})

test('the order day\'s early take-profit shows in filled.early, with the candle it was seen in', async () => {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create({ ...defaultIbSettings(A_TICKER, 1_000_000), splits: 20, ticker: A_TICKER, name: 'Tq', costPpm: 700, startDate: '2026-12-01' })
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, '2026-12-01')
  await k.sentAt(A_DAY, '04:30', DAY_ORDERS)
  k.candle(A_DAY, '10:00', 'regular', 362_000n)
  const parts = await k.partsAt(A_DAY)
  const [day] = await cycleDaysOf(f.repos, runId, parts, latestCycle(parts))
  expect(day).toMatchObject({ date: A_DAY, close: null })
  expect(day!.filled.early).toEqual({ shares: 75, seen: { by: 'candle', at: new Date(nyAt(A_DAY, '10:00') * 1000).toISOString(), session: 'regular' } })
  // The early sale counts in the books of the next morning: 100 - 75 shares.
  expect(day!.shares).toBe(25)
})

describe('the order day', () => {
  test('at 10:00 the order day with orders out is marked orderDay; other days, a day with no sent row and the earlier cycles are not', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create({ ...defaultIbSettings(A_TICKER, 1_000_000), splits: 20, ticker: A_TICKER, name: 'Tq', costPpm: 700, startDate: '2026-12-01' })
    const k = candlesKit(f, runId, A_TICKER)
    await k.fill('buy', 100, 315_000n, '2026-12-01')
    await k.sentAt(A_DAY, '04:30', DAY_ORDERS)
    const parts = await k.partsAt(A_DAY)
    const days = await cycleDaysOf(f.repos, runId, parts, latestCycle(parts))
    expect(days.map((d) => [d.date, d.filled.orderDay])).toEqual([[A_DAY, true], ['2026-12-01', false]])
    // Orders not sent yet for the order day: nothing to say about it (the day has no row, so it is no day of the cycle).
    const later = await k.partsAt(A_NEXT)
    expect((await cycleDaysOf(f.repos, runId, later, latestCycle(later))).map((d) => [d.date, d.filled.orderDay])).toEqual([[A_DAY, false], ['2026-12-01', false]])
  })

  test('the order day keeps its booked fills next to the mark; an ended cycle never has it', async () => {
    const s = await twoCycles()
    const parts = await s.partsAt(D5)
    expect((await s.days(parts, parts.cycles[0]!)).map((d) => d.filled.orderDay)).toEqual([false, false])
    expect((await s.days(parts, parts.cycles[1]!)).map((d) => [d.date, d.filled.orderDay])).toEqual([[D5, true], [D4, false], [D3, false]])
  })
})
