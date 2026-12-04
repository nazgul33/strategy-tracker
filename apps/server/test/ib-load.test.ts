import { describe, test, expect } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { loadIbParts, type IbSentOrders } from '../src/domain/ib/load'
import type { IbLogKind } from '../src/domain/ib/repo-types'
import type { DayBar } from '../src/domain/repo-types'
import { makeFakes } from './http-fakes'
import { ibRunInput } from './ib-day-fixture'
import { candle, startOf } from './price-bar-fixture'

const START = '2026-12-02'
const ORDER_DAY = '2026-12-09'

// what each day of `sent` holds beside its rows, which have their own tests below
const withoutRows = (sent: IbSentOrders[]) => sent.map(({ rows: _rows, ...day }) => day)

const dto = (over: Record<string, unknown> = {}) => ({ side: 'buy', type: 'loc', kind: 'main', price: '1000000', shares: 3, remarks: [], ...over })

async function setup() {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', START))
  const log = (tradeDate: string, kind: IbLogKind, orders: unknown, state: unknown = { cycleSeq: 1 }) => f.repos.ibDayLogRepo.insert({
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

  test("sent holds the newest morning or resend row per day, from the latest cycle's start", async () => {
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
    expect(withoutRows((await load()).sent)).toEqual([
      {
        tradeDate: '2026-12-03', cycleSeq: 1,
        orders: [
          { side: 'buy', type: 'loc', kind: 'main', price: 1_000_000n, shares: 2, remarks: [] },
          { side: 'sell', type: 'limit', kind: 'take-profit', price: 1_150_000n, shares: 5, remarks: ['above-range', 'big-number'] },
        ],
      },
      { tradeDate: '2026-12-04', cycleSeq: 1, orders: [{ side: 'sell', type: 'moc', kind: 'quarter', price: null, shares: 4, remarks: [] }] },
    ])
  })

  test('the newest row of a day wins whatever its kind: a morning row logged after a resend', async () => {
    const { log, load } = await setup()
    const resent = await log('2026-12-03', 'resend', [dto({ shares: 2 })])
    const morning = await log('2026-12-03', 'morning', [dto({ shares: 1 })])
    expect(morning).toBeGreaterThan(resent)
    expect(withoutRows((await load()).sent)).toEqual([
      { tradeDate: '2026-12-03', cycleSeq: 1, orders: [{ side: 'buy', type: 'loc', kind: 'main', price: 1_000_000n, shares: 1, remarks: [] }] },
    ])
  })

  test('a row of an earlier cycle is left out, and a row on the day the latest cycle starts is kept', async () => {
    const { f, runId, log, load } = await setup()
    await log('2026-12-03', 'morning', [dto()])
    await log('2026-12-07', 'morning', [], { cycleSeq: 2 })
    const first = (await f.repos.ibCycleRepo.latest(runId))!
    await f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: '2026-12-07' })
    expect(withoutRows((await load()).sent)).toEqual([{ tradeDate: '2026-12-07', cycleSeq: 2, orders: [] }])
  })

  test('a run with no cycle has nothing sent', async () => {
    const { f, log, load } = await setup()
    await log('2026-12-03', 'morning', [dto()])
    f.ib.cycles.length = 0
    expect(withoutRows((await load()).sent)).toEqual([])
  })

  describe('a row whose orders cannot be read comes back with orders null', () => {
    const unreadable: [string, unknown][] = [
      ['broken JSON', '[{"side":"buy"'],
      ['an item with a float share count', [dto({ shares: 1.5 })]],
      ['an unknown order type', [dto({ type: 'stop' })]],
      ['orders that are not a list', { orders: [] }],
      ['an item that is not an object', [null]],
      ['an unknown side', [dto({ side: 'short' })]],
      ['an unknown order kind', [dto({ kind: 'bonus' })]],
      ['a kind that is not a string', [dto({ kind: 7 })]],
      ['no shares', [dto({ shares: 0 })]],
      ['a negative share count', [dto({ shares: -2 })]],
      ['a share count written as text', [dto({ shares: '3' })]],
      ['a price with a decimal point', [dto({ price: '100.5' })]],
      ['a negative price', [dto({ price: '-100' })]],
      ['an empty price', [dto({ price: '' })]],
      ['a price that is a number', [dto({ price: 1_000_000 })]],
      ['a missing price', [{ side: 'buy', type: 'loc', kind: 'main', shares: 3, remarks: [] }]],
      ['remarks that are not a list', [dto({ remarks: 'big-number' })]],
      ['an unknown remark', [dto({ remarks: ['big-number', 'late'] })]],
      ['a remark that is not a string', [dto({ remarks: [1] })]],
      ['one bad item after a good one', [dto(), dto({ shares: 2.5 })]],
      ['a LOC order with no price', [dto({ price: null })]],
      ['a limit order with no price', [dto({ side: 'sell', type: 'limit', kind: 'take-profit', price: null })]],
      ['a MOC order with a price', [dto({ side: 'sell', type: 'moc', kind: 'quarter' })]],
    ]
    test.each(unreadable)('%s', async (_what, orders) => {
      const { log, load } = await setup()
      await log('2026-12-03', 'morning', orders)
      expect(withoutRows((await load()).sent)).toEqual([{ tradeDate: '2026-12-03', cycleSeq: 1, orders: null }])
    })

    test('an unreadable newest row is not replaced by the readable row before it', async () => {
      const { log, load } = await setup()
      await log('2026-12-03', 'morning', [dto()])
      await log('2026-12-03', 'resend', 'not json')
      expect(withoutRows((await load()).sent)).toEqual([{ tradeDate: '2026-12-03', cycleSeq: 1, orders: null }])
    })
  })

  test('cycleSeq comes from the logged state', async () => {
    const { log, load } = await setup()
    await log('2026-12-02', 'morning', [dto()], { cycleSeq: 4, kind: 'first-half' })
    await log('2026-12-03', 'morning', [dto()], '{"cycleSeq":')
    await log('2026-12-04', 'morning', [dto()], { cycleSeq: 1.5 })
    await log('2026-12-07', 'morning', [dto()], { kind: 'first-half' })
    await log('2026-12-08', 'morning', [dto()], 'null')
    await log('2026-12-09', 'morning', [dto()], { cycleSeq: '2' })
    const sent = (await load()).sent
    expect(sent.map((s) => [s.tradeDate, s.cycleSeq])).toEqual([
      ['2026-12-02', 4], ['2026-12-03', null], ['2026-12-04', null], ['2026-12-07', null], ['2026-12-08', null], ['2026-12-09', null],
    ])
    // The orders are read whatever the state holds.
    expect(sent.every((s) => s.orders?.length === 1)).toBe(true)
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

    test('one read of the candles, for the sent days that are not settled and the order day, each once', async () => {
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

  test('sent lists every row of a day, with when it was written', async () => {
    const { f, log, load } = await setup()
    const first = await log('2026-12-03', 'morning', [dto({ shares: 1 })])
    const second = await log('2026-12-03', 'resend', [dto({ shares: 2 })], { cycleSeq: 2 })
    f.ib.logs.find((r) => r.id === second)!.createdAt = '2026-11-15 00:00:30'
    const [day] = (await load()).sent
    expect(day!.rows.map((r) => [r.id, r.cycleSeq, r.orders![0]!.shares])).toEqual([[first, 1, 1], [second, 2, 2]])
    expect(day!.rows[1]!.sentAt - day!.rows[0]!.sentAt).toBe(30)
    expect([day!.cycleSeq, day!.orders![0]!.shares]).toEqual([2, 2])
  })

  test('assumeBefore is what the caller gave', async () => {
    const { load } = await setup()
    expect((await load('2026-12-09')).assumeBefore).toBe('2026-12-09')
    expect((await load('2026-12-21')).assumeBefore).toBe('2026-12-21')
  })

  test('ensureCycle loads the parts with its target, also after it opened a cycle', async () => {
    const { f, runId, log } = await setup()
    const run = (await f.repos.ibRunRepo.get(runId))!
    expect((await ensureCycle(run, f.repos, '2026-12-03')).parts).toMatchObject({ assumeBefore: '2026-12-03', sent: [] })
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
    expect(parts.sent.map((s) => [s.tradeDate, s.cycleSeq])).toEqual([['2026-12-04', 2]])
  })
})
