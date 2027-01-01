import { describe, test, expect } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import type { IbStoredDay } from '../src/domain/ib/day-plan'
import { loadIbParts } from '../src/domain/ib/load'
import { backfillDayPlans } from '../src/domain/ib/plan-backfill'
import type { IbLogKind } from '../src/domain/ib/repo-types'
import type { DayBar } from '../src/domain/repo-types'
import { makeFakes } from './http-fakes'
import { ibRunInput } from './ib-day-fixture'
import { candle, startOf } from './price-bar-fixture'
import { insertLimitOnly, insertLogRow } from './ib-plan-fixture'

const START = '2026-12-02'
const ORDER_DAY = '2026-12-09'

// a day's orders and cycle, without its parts
const ofDays = (plans: IbStoredDay[]) => plans.map(({ tradeDate, cycleSeq, orders }) => ({ tradeDate, cycleSeq, orders }))

const dto = (over: Record<string, unknown> = {}) => ({ side: 'buy', type: 'loc', kind: 'main', price: '1000000', shares: 3, remarks: [], ...over })

async function setup() {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', START))
  const log = (tradeDate: string, kind: IbLogKind, orders: unknown, state: unknown = { cycleSeq: 1 }) => insertLogRow(f.repos, {
    runId, tradeDate, kind, engineVersion: 3, explainJson: '[]',
    stateJson: typeof state === 'string' ? state : JSON.stringify(state), ordersJson: typeof orders === 'string' ? orders : JSON.stringify(orders),
  })
  const load = async (assumeBefore = ORDER_DAY) => loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, assumeBefore)
  return { f, runId, log, load }
}

describe('loadIbParts', () => {
  test('loads the highs with the closes', async () => {
    const { f, load } = await setup()
    await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate: '2026-12-02', close: 1_000_000n, high: 1_050_000n })
    await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate: '2026-12-03', close: 1_010_000n })
    await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-04', close: 1_020_000n }])
    expect((await load()).closes).toEqual([
      { date: '2026-12-02', close: 1_000_000n, high: 1_050_000n },
      { date: '2026-12-03', close: 1_010_000n, high: null },
      { date: '2026-12-04', close: 1_020_000n, high: null },
    ])
  })

  test("plans holds each day as its parts were first stored, from the latest cycle's start", async () => {
    const { log, load } = await setup()
    await log('2026-12-01', 'morning', [dto({ shares: 9 })])
    const first = await log('2026-12-03', 'morning', [dto({ shares: 1 })])
    const later = await log('2026-12-04', 'morning', [dto({ side: 'sell', type: 'moc', kind: 'quarter', price: null, shares: 4 })])
    const resent = await log('2026-12-03', 'resend', [
      dto({ shares: 2 }),
      dto({ side: 'sell', type: 'limit', kind: 'take-profit', price: '1150000', shares: 5, remarks: ['above-range', 'big-number'] }),
    ])
    await log('2026-12-03', 'provisional', [dto({ shares: 7 })])
    await log('2026-12-07', 'provisional', [dto({ shares: 8 })])
    await log('2026-12-08', 'skipped', [])
    await log('2026-12-08', 'paused', [])
    expect(resent).toBeGreaterThan(later)
    expect(first).toBeLessThan(later)
    expect(ofDays((await load()).plans)).toEqual([
      {
        tradeDate: '2026-12-03', cycleSeq: 1,
        orders: [{ side: 'buy', type: 'loc', kind: 'main', price: 1_000_000n, shares: 1, remarks: [] }],
      },
      { tradeDate: '2026-12-04', cycleSeq: 1, orders: [{ side: 'sell', type: 'moc', kind: 'quarter', price: null, shares: 4, remarks: [] }] },
    ])
  })

  test('a log row that fixed no part is not read: the day is its stored parts', async () => {
    const { f, runId, log, load } = await setup()
    // Inserted as it is, with no part: `log` writes the first sent row of a day with its parts.
    const resent = await f.repos.ibDayLogRepo.insert({
      runId, tradeDate: '2026-12-03', kind: 'resend', engineVersion: 3, explainJson: '[]', stateJson: '{"cycleSeq":1}', ordersJson: JSON.stringify([dto({ shares: 2 })]),
    })
    const morning = await log('2026-12-03', 'morning', [dto({ shares: 1 })])
    expect(morning).toBeGreaterThan(resent)
    expect(ofDays((await load()).plans)).toEqual([
      { tradeDate: '2026-12-03', cycleSeq: 1, orders: [{ side: 'buy', type: 'loc', kind: 'main', price: 1_000_000n, shares: 1, remarks: [] }] },
    ])
  })

  test('a row of an earlier cycle is left out, and a row on the day the latest cycle starts is kept', async () => {
    const { f, runId, log, load } = await setup()
    await log('2026-12-03', 'morning', [dto()])
    await log('2026-12-07', 'morning', [], { cycleSeq: 2 })
    const first = (await f.repos.ibCycleRepo.latest(runId))!
    await f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: '2026-12-07' })
    expect(ofDays((await load()).plans)).toEqual([{ tradeDate: '2026-12-07', cycleSeq: 2, orders: [] }])
  })

  test('a run with no cycle has no plan', async () => {
    const { f, log, load } = await setup()
    await log('2026-12-03', 'morning', [dto()])
    f.ib.cycles.length = 0
    expect(ofDays((await load()).plans)).toEqual([])
  })

  test('a later log row, even one that cannot be read, does not change the stored day; a part that cannot be read gives the day no orders', async () => {
    const { log, load } = await setup()
    await log('2026-12-03', 'morning', [dto()])
    await log('2026-12-03', 'resend', 'not json')
    await log('2026-12-04', 'morning', 'not json')
    expect((await load()).plans.map((d) => [d.tradeDate, d.orders?.length ?? null])).toEqual([['2026-12-03', 1], ['2026-12-04', null]])
  })

  test('a day with a cancel mark is not one of the plans, `cancelled` names it, and no candle of it is asked for; a day with only its limit part is one', async () => {
    const { f, runId, log } = await setup()
    await log('2026-12-03', 'morning', [dto()])
    await log('2026-12-04', 'morning', [dto()])
    await insertLimitOnly(f.repos, { runId, tradeDate: '2026-12-07', limit: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 1_150_000n, shares: 5, remarks: [] }] })
    await f.repos.ibDayCancelRepo.put(runId, '2026-12-04', { cause: 'pause' })
    const asked: string[][] = []
    const priceBarRepo = { async barsOn(_ticker: string, days: readonly string[]) { asked.push([...days]); return [] } }
    const parts = await loadIbParts((await f.repos.ibRunRepo.get(runId))!, { ...f.repos, priceBarRepo }, ORDER_DAY)
    expect(parts.plans.map((d) => [d.tradeDate, d.limit !== null, d.close !== null])).toEqual([['2026-12-03', true, true], ['2026-12-07', true, false]])
    expect(parts.cancelled).toEqual(['2026-12-04'])
    expect(asked).toEqual([['2026-12-03', '2026-12-07', ORDER_DAY]])
  })

  test("cycleSeq is what the parts hold; a backfilled day takes it from its row's state", async () => {
    const { f, runId, load } = await setup()
    // Rows written before the parts were stored: the start-up backfill gives each day its parts.
    const log = (tradeDate: string, _kind: 'morning', orders: unknown, state: unknown) => f.repos.ibDayLogRepo.insert({
      runId, tradeDate, kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: typeof state === 'string' ? state : JSON.stringify(state), ordersJson: JSON.stringify(orders),
    })
    await log('2026-12-02', 'morning', [dto()], { cycleSeq: 4, kind: 'first-half' })
    await log('2026-12-03', 'morning', [dto()], '{"cycleSeq":')
    await log('2026-12-04', 'morning', [dto()], { cycleSeq: 1.5 })
    await log('2026-12-07', 'morning', [dto()], { kind: 'first-half' })
    await log('2026-12-08', 'morning', [dto()], 'null')
    await log('2026-12-09', 'morning', [dto()], { cycleSeq: '2' })
    await backfillDayPlans(f.repos, () => {})
    const { plans } = await load()
    expect(plans.map((s) => [s.tradeDate, s.cycleSeq])).toEqual([
      ['2026-12-02', 4], ['2026-12-03', null], ['2026-12-04', null], ['2026-12-07', null], ['2026-12-08', null], ['2026-12-09', null],
    ])
    // The orders are read whatever the state holds.
    expect(plans.every((s) => s.orders?.length === 1)).toBe(true)
  })

  test("settled lists the run's marks", async () => {
    const { f, runId, load } = await setup()
    const other = await f.repos.ibRunRepo.create(ibRunInput('SOXL', 'Sx', START))
    await f.repos.ibSettledDayRepo.mark(runId, '2026-12-04', 'manual')
    await f.repos.ibSettledDayRepo.mark(runId, '2026-12-03', 'assumed')
    await f.repos.ibSettledDayRepo.mark(other, '2026-12-03', 'manual')
    expect((await load()).settled.map((d) => [d.runId, d.tradeDate, d.how])).toEqual([[runId, '2026-12-03', 'assumed'], [runId, '2026-12-04', 'manual']])
  })

  describe('bars', () => {
    const bar = (startAt: number, tradeDate: string): DayBar => ({ startAt, tradeDate, session: 'regular', high: 1_100_000n, close: 1_000_000n })
    const spied = (f: Awaited<ReturnType<typeof setup>>['f'], answer: DayBar[]) => {
      const calls: [string, string[]][] = []
      const priceBarRepo = { async barsOn(ticker: string, days: readonly string[]) { calls.push([ticker, [...days]]); return answer } }
      return { calls, repos: { ...f.repos, priceBarRepo } }
    }

    test('one read of the candles, for the planned days that are not settled and the order day, each once', async () => {
      const { f, runId, log } = await setup()
      await log('2026-12-03', 'morning', [dto()])
      await log('2026-12-04', 'morning', [dto()])
      await log('2026-12-07', 'morning', [dto()])
      await log('2026-12-07', 'resend', [dto()])
      await log('2026-12-09', 'resend', [dto()])
      await f.repos.ibSettledDayRepo.mark(runId, '2026-12-04', 'manual')
      const answer = [bar(1, '2026-12-03'), bar(2, '2026-12-09')]
      const { calls, repos } = spied(f, answer)
      const parts = await loadIbParts((await f.repos.ibRunRepo.get(runId))!, repos, ORDER_DAY)
      expect(calls).toEqual([['TQQQ', ['2026-12-03', '2026-12-07', ORDER_DAY]]])
      expect(parts.bars).toBe(answer)
    })

    test('a run with no cycle asks for the order day only', async () => {
      const { f, runId, log } = await setup()
      await log('2026-12-03', 'morning', [dto()])
      f.ib.cycles.length = 0
      const { calls, repos } = spied(f, [])
      const parts = await loadIbParts((await f.repos.ibRunRepo.get(runId))!, repos, ORDER_DAY)
      expect(calls).toEqual([['TQQQ', [ORDER_DAY]]])
      expect(parts.bars).toEqual([])
    })

    test('the fakes have no candle unless a test stores some, and then answer the stored ones of the days', async () => {
      const { f, log, load } = await setup()
      await log('2026-12-03', 'morning', [dto()])
      expect((await load()).bars).toEqual([])
      await f.repos.priceBarRepo.store('TQQQ', '30m', [candle('2026-12-03', 0), candle('2026-12-04', 0)], '2026-12-09', '')
      expect((await load()).bars).toEqual([{ startAt: startOf('2026-12-03', 0), tradeDate: '2026-12-03', session: 'regular', high: 210_000n, close: 200_000n }])
    })
  })

  test('ensureCycle loads the parts with its target, also after it opened a cycle', async () => {
    const { f, runId, log } = await setup()
    const run = (await f.repos.ibRunRepo.get(runId))!
    expect((await ensureCycle(run, f.repos, '2026-12-03')).parts).toMatchObject({ assumeBefore: '2026-12-03', plans: [] })
    // Bought on 12-02 and sold out on 12-03: the replay finds the cycle ended on 12-04 and opens the next one from that day.
    const fill = (side: 'buy' | 'sell', price: bigint, filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares: 9, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await fill('buy', 110_000n, '2026-12-02')
    await fill('sell', 120_000n, '2026-12-03')
    await log('2026-12-03', 'morning', [dto()])
    await log('2026-12-04', 'morning', [dto()], { cycleSeq: 2 })
    const { parts } = await ensureCycle(run, f.repos, '2026-12-08')
    expect(parts.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, START], [2, '2026-12-04']])
    expect(parts.assumeBefore).toBe('2026-12-08')
    expect(parts.plans.map((s) => [s.tradeDate, s.cycleSeq])).toEqual([['2026-12-04', 2]])
  })
})
