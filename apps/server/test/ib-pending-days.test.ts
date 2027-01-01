import { describe, expect, it, spyOn } from 'bun:test'
import { ibAssumeDay } from '@st/strategies/infinite-buying'
import { closeBefore } from '../src/domain/ib/candle-check'
import { orderDto } from '../src/domain/ib/order-wire'
import { loadDaysExpected } from '../src/domain/ib/pending-days'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, assumedSetup, order } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { insertLimitOnly, insertLogRow } from './ib-plan-fixture'

type Setup = Awaited<ReturnType<typeof assumedSetup>>
const read = async (s: Setup, dates: string[]) => loadDaysExpected((await s.f.repos.ibRunRepo.get(s.runId))!, dates, s.f.repos)

describe('what a day expected', () => {
  const LIMIT = DAY_ORDERS[3]!
  /** A day with its close and high stored: the main buy and the take-profit of `DAY_ORDERS` would fill. */
  const closed = async () => {
    const s = await assumedSetup()
    await s.close(A_DAY, 310_200n, 365_000n)
    const expected = async () => (await read(s, [A_DAY])).get(A_DAY)!
    return { ...s, expected }
  }

  it('two parts: a take-profit fill and a buy fill are both expected', async () => {
    const s = await closed()
    await s.sent(A_DAY, DAY_ORDERS)
    expect((await s.expected()).rows!.map((r) => r.order.kind)).toEqual(['main', 'average', 'quarter', 'take-profit'])
  })

  it('only the limit part: the take-profit is expected, a buy is not', async () => {
    const s = await closed()
    await insertLimitOnly(s.f.repos, { runId: s.runId, tradeDate: A_DAY, limit: [LIMIT] })
    expect((await s.expected()).rows!.map((r) => r.order.kind)).toEqual(['take-profit'])
  })

  it('no part: nothing is expected', async () => {
    const s = await closed()
    expect(await s.expected()).toMatchObject({ rows: null, checked: true })
  })

  it('a cancelled day expects nothing', async () => {
    for (const by of [{ cause: 'split' as const, splitOn: A_DAY }, { cause: 'pause' as const }]) {
      const s = await closed()
      await s.sent(A_DAY, DAY_ORDERS)
      await s.f.repos.ibDayCancelRepo.put(s.runId, A_DAY, by)
      expect(await s.expected()).toEqual({ date: A_DAY, rows: null, checked: true, close: 310_200n, high: 365_000n })
    }
  })

  it('an unreadable part: nothing is expected and nothing throws', async () => {
    const s = await closed()
    await s.sent(A_DAY, 'not json')
    expect(await s.expected()).toMatchObject({ rows: null, checked: true })
  })

  it('a day of an earlier cycle is read as well', async () => {
    const s = await closed()
    await s.sent(A_DAY, DAY_ORDERS)
    const first = (await s.f.repos.ibCycleRepo.latest(s.runId))!
    await s.f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: A_NEXT })
    expect((await s.expected()).rows).toHaveLength(4)
  })

  it('a stored day is final: a later sent row of the date is not read', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 300_000n, 7)])
    await s.close(A_DAY, 310_200n, 318_000n)
    const day = (await read(s, [A_DAY])).get(A_DAY)!
    expect(day).toEqual({ date: A_DAY, rows: ibAssumeDay(DAY_ORDERS, 310_200n, 318_000n), checked: true, close: 310_200n, high: 318_000n })
  })

  it('what the morning sent is read when nothing was resent, with the day\'s close and high', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    const day = (await read(s, [A_DAY])).get(A_DAY)!
    expect(day.rows?.map((r) => [r.order.kind, r.outcome])).toEqual([
      ['main', 'filled'], ['average', 'not-filled'], ['quarter', 'not-filled'], ['take-profit', 'uncertain'],
    ])
  })

  it('a day of an earlier cycle is read too', async () => {
    const s = await assumedSetup()
    const first = (await s.f.repos.ibCycleRepo.latest(s.runId))!
    await s.f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: A_NEXT })
    await s.sent(A_DAY, DAY_ORDERS, { cycleSeq: 1 })
    await s.close(A_DAY, 310_200n)
    const day = (await read(s, [A_DAY])).get(A_DAY)!
    expect(day.checked).toBe(true)
    expect(day.rows?.[0]).toMatchObject({ order: { kind: 'main' }, outcome: 'filled', fillPrice: 310_200n })
  })

  it('a day with only a skipped row has no orders', async () => {
    const s = await assumedSetup()
    // Each of these carries real orders: only the kind keeps them from counting as sent.
    for (const kind of ['skipped', 'paused', 'provisional'] as const) {
      await insertLogRow(s.f.repos, {
        runId: s.runId, tradeDate: A_DAY, kind, engineVersion: 3, explainJson: '[]', stateJson: '{}', ordersJson: JSON.stringify(DAY_ORDERS.map(orderDto)),
      })
    }
    await s.close(A_DAY, 310_200n)
    expect((await read(s, [A_DAY])).get(A_DAY)).toEqual({ date: A_DAY, rows: null, checked: true, close: 310_200n, high: null })
  })

  it('a day with no log row at all has no orders, even with no close', async () => {
    const s = await assumedSetup()
    expect((await read(s, [A_DAY])).get(A_DAY)).toEqual({ date: A_DAY, rows: null, checked: true, close: null, high: null })
  })

  it('an unreadable row has no orders', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, 'not json')
    await s.sent(A_NEXT, JSON.stringify([{ side: 'buy', type: 'loc', kind: 'main', price: '314000', shares: 0, remarks: [] }]))
    await s.close(A_DAY, 310_200n)
    const days = await read(s, [A_DAY, A_NEXT])
    expect(days.get(A_DAY)).toMatchObject({ rows: null, checked: true })
    expect(days.get(A_NEXT)).toMatchObject({ rows: null, checked: true })
  })

  it('a stored high below its close counts as none', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 365_000n, 360_000n)
    const day = (await read(s, [A_DAY])).get(A_DAY)!
    expect(day).toMatchObject({ close: 365_000n, high: null })
    // With the high ignored the take-profit limit sell is judged on the close, which reached its price.
    expect(day.rows?.[3]).toEqual({ order: DAY_ORDERS[3]!, outcome: 'filled', fillPrice: 362_000n, place: 'before-close', seen: null, highReached: false })
  })

  it('a provider\'s split recorded for a later day: the stored close is read in the day\'s own basis', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 155_100n, 159_000n)
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: '2026-12-09', numerator: 2, denominator: 1 }, [])
    const day = (await read(s, [A_DAY])).get(A_DAY)!
    expect(day).toMatchObject({ close: 310_200n, high: 318_000n, checked: true })
    expect(day.rows?.[0]).toMatchObject({ outcome: 'filled', fillPrice: 310_200n })
  })

  it('a denied split does not change the close of a day before it', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 155_100n, 159_000n)
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: '2026-12-09', numerator: 2, denominator: 1 }, [])
    await s.f.repos.ibCorrectionRepo.insert({
      runId: s.runId, kind: 'none', effectiveOn: '2026-12-09', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null,
    })
    expect((await read(s, [A_DAY])).get(A_DAY)).toMatchObject({ close: 310_200n, high: 318_000n })
  })

  it('the days are read through the stored parts, the cancel marks and the candles, once each, and never through the log', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.sent(A_NEXT, DAY_ORDERS)
    const log = s.f.repos.ibDayLogRepo
    const calls: string[] = []
    const parts = s.f.repos.ibDayPlanRepo
    const forDates = parts.forDates.bind(parts)
    parts.forDates = async (...args) => { calls.push('forDates'); return forDates(...args) }
    const marks = s.f.repos.ibDayCancelRepo
    const listFrom = marks.listFrom.bind(marks)
    marks.listFrom = async (...args) => { calls.push('marks'); return listFrom(...args) }
    log.listForDate = async () => { calls.push('listForDate'); throw new Error('the log was read') }
    const bars = s.f.repos.priceBarRepo
    const candles = bars.barsOn.bind(bars)
    bars.barsOn = async (...args) => { calls.push('barsOn'); return candles(...args) }
    log.latestForDate = async () => { calls.push('latestForDate'); throw new Error('the whole row was read') }
    const days = await read(s, [A_NEXT, A_DAY])
    expect(calls.sort()).toEqual(['barsOn', 'forDates', 'marks'])
    expect(days.get(A_DAY)).toMatchObject({ orders: DAY_ORDERS, checked: false })
    expect(days.get(A_NEXT)).toMatchObject({ orders: DAY_ORDERS, checked: false })
  })

  it('no stored close: not checked', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    expect((await read(s, [A_DAY])).get(A_DAY)).toEqual({ date: A_DAY, rows: null, checked: false, close: null, high: null, orders: DAY_ORDERS,
      judgement: { order: DAY_ORDERS[3], outcome: 'uncertain', place: null, seen: null },
    })
  })

  it('the previous close is the newest one stored before the day, however long ago: the candles are checked against it as `earlyDaysOf` checks them', async () => {
    const s = await assumedSetup()
    const k = candlesKit(s.f, s.runId, A_TICKER)
    await s.sent(A_DAY, DAY_ORDERS)
    // 25 days before the order day, with no close between: beyond a 10-day look-back, inside the parts' read.
    await s.close('2026-11-12', 310_000n)
    k.candle(A_DAY, '10:00', 'regular', 465_000n)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    let day
    try {
      day = (await read(s, [A_DAY])).get(A_DAY)!
      expect(log.mock.calls).toEqual([["[ib-candles] dropped TQQQ 2026-12-07 (before): previous close of 2026-11-12 31.0000, a candle's close 46.5000; judged without candles"]])
    } finally {
      log.mockRestore()
    }
    expect(day).toMatchObject({ checked: false, close: null })
    expect(day.judgement).toMatchObject({ outcome: 'uncertain', seen: null })
    const parts = await s.partsAt(A_DAY)
    expect(closeBefore(parts.closes, A_DAY)).toEqual({ date: '2026-11-12', close: 310_000n })
  })

  it('days are read together, once each; no dates give an empty answer', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n)
    await s.close(A_NEXT, 320_000n)
    const days = await read(s, [A_NEXT, A_DAY, A_DAY])
    expect([...days.keys()]).toEqual([A_DAY, A_NEXT])
    expect(days.get(A_DAY)?.checked).toBe(true)
    expect(days.get(A_NEXT)).toMatchObject({ rows: null, checked: true, close: 320_000n })
    expect((await read(s, [])).size).toBe(0)
  })
})
