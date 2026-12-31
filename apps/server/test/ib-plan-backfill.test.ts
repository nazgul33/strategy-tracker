import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { ibJudgeTakeProfit, type IbOrder } from '@st/strategies/infinite-buying'
import { judgeDay } from '../src/domain/ib/day-judgement'
import { wire } from '../src/domain/ib/day-log'
import { storedDaysOf } from '../src/domain/ib/day-plan'
import { backfillDayPlans, partsOfLogRow } from '../src/domain/ib/plan-backfill'
import { orderDto } from '../src/domain/ib/order-wire'
import type { IbDayLogRow, NewIbDayLog } from '../src/domain/ib/repo-types'
import { ordersOf, sentOrdersOf } from '../src/domain/ib/sent-orders'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { runBootSweeps } from '../src/wire/boot-sweeps'
import { makeRepos, now } from './boot-sweeps-fixture'
import { DAY_ORDERS } from './ib-assumed-fixture'
import { ibDaySetup, silence } from './ib-day-fixture'

const DAY = '2026-12-01'
const AT_0430 = nyInstant(DAY, '04:30')
const AT_0510 = nyInstant(DAY, '05:10')

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const ordersText = (takeProfit: bigint) => wire(DAY_ORDERS.map((o) => orderDto(o.kind === 'take-profit' ? { ...o, price: takeProfit } : o)))
const STATE = { cycleSeq: 2, ref: { price: '101000', source: 'premarket' } }

async function setup() {
  const s = await ibDaySetup()
  const row = (o: Partial<NewIbDayLog> = {}): NewIbDayLog => ({
    runId: s.runId, tradeDate: DAY, kind: 'morning', stateJson: JSON.stringify(STATE), ordersJson: ordersText(361_000n),
    explainJson: '["e"]', engineVersion: 5, at: AT_0430, delivery: 'telegram', ...o,
  })
  return { ...s, repos: s.f.repos, row }
}

async function oldDay() {
  const d = await setup()
  await d.repos.ibDayLogRepo.insert(d.row())
  await d.repos.ibDayLogRepo.insert(d.row({ kind: 'resend', ordersJson: ordersText(362_000n), at: AT_0510 }))
  return d
}

describe('backfillDayPlans', () => {
  test('a day before the change gets two parts from its newest sent row', async () => {
    const { repos, runId, f, sent } = await oldDay()
    const logs = structuredClone(f.ib.logs)
    expect(await backfillDayPlans(repos, () => {})).toBe(2)
    const parts = await repos.ibDayPlanRepo.full(runId, DAY)
    expect(parts.map((p) => [p.part, p.fixedAt])).toEqual([['limit', AT_0510], ['close', AT_0510]])
    expect(ordersOf(parts[0]!.ordersJson)![0]!.price).toBe(362_000n)
    expect(ordersOf(parts[1]!.ordersJson)!.map((o) => o.kind)).toEqual(DAY_ORDERS.filter((o) => o.kind !== 'take-profit').map((o) => o.kind))
    for (const p of parts) {
      expect(p).toMatchObject({
        cycleSeq: 2, stateJson: JSON.stringify(STATE), explainJson: '["e"]', engineVersion: 5,
        price: { price: 101_000n, source: 'premarket', at: null, candle: null },
      })
    }
    // Nothing but the parts is written, and nothing is sent.
    expect(f.ib.logs).toEqual(logs)
    expect([f.ib.cancels, f.ib.holds, f.ib.notices, sent]).toEqual([[], [], [], []])
  })

  test('it is idempotent and leaves a day with a part alone', async () => {
    const { repos, f, runId, row } = await oldDay()
    await repos.ibDayLogRepo.insert(row({ tradeDate: '2026-12-02' }))
    await repos.ibDayPlanRepo.backfill([partsOfLogRow({ ...row({ tradeDate: '2026-12-02' }), id: 0 } as unknown as IbDayLogRow, 1)[0]!])
    expect(await backfillDayPlans(repos, () => {})).toBe(2)
    expect((await repos.ibDayPlanRepo.full(runId, '2026-12-02')).map((p) => [p.part, p.fixedAt])).toEqual([['limit', 1]])
    const before = structuredClone(f.ib.plans)
    expect(await backfillDayPlans(repos, () => {})).toBe(0)
    expect(f.ib.plans).toEqual(before)
  })

  test.each([
    ['not json', 'not json'],
    ['a list with an order that cannot be read', '[{"side":"buy"}]'],
  ])('an unreadable row (%s) becomes a day with no readable orders', async (_, text) => {
    const { repos, runId, row } = await setup()
    await repos.ibDayLogRepo.insert(row({ ordersJson: text, stateJson: '{' }))
    expect(await backfillDayPlans(repos, () => {})).toBe(2)
    const parts = await repos.ibDayPlanRepo.full(runId, DAY)
    expect(parts.map((p) => p.ordersJson)).toEqual(['[]', text])
    expect(parts.map((p) => [p.cycleSeq, p.price, p.stateJson])).toEqual([[null, null, '{'], [null, null, '{']])
    expect(storedDaysOf(parts)[0]!.orders).toBeNull()
  })

  test('a skipped, paused or provisional row gives no plan', async () => {
    const { repos, row, f } = await setup()
    await repos.ibDayLogRepo.insert(row({ kind: 'skipped', tradeDate: '2026-12-01' }))
    await repos.ibDayLogRepo.insert(row({ kind: 'paused', tradeDate: '2026-12-02' }))
    await repos.ibDayLogRepo.insert(row({ kind: 'provisional', tradeDate: '2026-12-03' }))
    expect(await backfillDayPlans(repos, () => {})).toBe(0)
    expect(f.ib.plans).toEqual([])
  })

  test('one row that fails is logged and the others are written', async () => {
    const { repos, runId, row } = await setup()
    await repos.ibDayLogRepo.insert(row())
    await repos.ibDayLogRepo.insert(row({ tradeDate: '2026-12-02' }))
    const write = repos.ibDayPlanRepo.backfill.bind(repos.ibDayPlanRepo)
    repos.ibDayPlanRepo.backfill = async (parts) => { if (parts[0]!.tradeDate === DAY) throw new Error('db down'); return write(parts) }
    const lines: string[] = []
    expect(await backfillDayPlans(repos, (m) => lines.push(m))).toBe(2)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(`run ${runId}, ${DAY}`)
    expect(lines[0]).toContain('db down')
    expect((await repos.ibDayPlanRepo.full(runId, '2026-12-02'))).toHaveLength(2)
  })
})

describe('the limit part keeps the moment its take-profit was first sent', () => {
  const AT_0800 = nyInstant(DAY, '08:00')
  const AT_1012 = nyInstant(DAY, '10:12')
  const same = ordersText(361_000n)
  const changed = ordersText(362_000n)
  const noTakeProfit = wire(DAY_ORDERS.filter((o) => o.kind !== 'take-profit').map(orderDto))
  const notPlaced = wire(DAY_ORDERS.map((o) => orderDto(o.kind === 'take-profit' ? { ...o, remarks: ['above-range' as const] } : o)))

  /** The fixed moments of the backfilled `limit` and `close` parts of a day sent with these rows. */
  async function fixedAts(...rows: (Partial<NewIbDayLog> & { at: number })[]) {
    const d = await setup()
    for (const [i, r] of rows.entries()) await d.repos.ibDayLogRepo.insert(d.row({ kind: i === 0 ? 'morning' : 'resend', ...r }))
    expect(await backfillDayPlans(d.repos, () => {})).toBe(2)
    return (await d.repos.ibDayPlanRepo.full(d.runId, DAY)).map((p) => p.fixedAt)
  }

  test('a day sent again with the same orders: the limit part has the first moment, everything else the newest row', async () => {
    const d = await setup()
    await d.repos.ibDayLogRepo.insert(d.row({ explainJson: '["first"]', engineVersion: 4 }))
    await d.repos.ibDayLogRepo.insert(d.row({ kind: 'resend', at: AT_1012 }))
    await backfillDayPlans(d.repos, () => {})
    const parts = await d.repos.ibDayPlanRepo.full(d.runId, DAY)
    expect(parts.map((p) => [p.part, p.fixedAt])).toEqual([['limit', AT_0430], ['close', AT_1012]])
    expect(parts.map((p) => [p.explainJson, p.engineVersion])).toEqual([['["e"]', 5], ['["e"]', 5]])
  })

  test('the series starts after the row that changed the take-profit', async () => {
    expect(await fixedAts({ ordersJson: same, at: AT_0430 }, { ordersJson: changed, at: AT_0510 }, { ordersJson: changed, at: AT_1012 })).toEqual([AT_0510, AT_1012])
  })

  test.each([
    ['another cycle number', { stateJson: '{"cycleSeq":1}' }],
    ['no cycle number', { stateJson: '{}' }],
    ['orders that cannot be read', { ordersJson: 'not json' }],
    ['no take-profit', { ordersJson: noTakeProfit }],
    ['another share count', { ordersJson: wire(DAY_ORDERS.map((o) => orderDto(o.kind === 'take-profit' ? { ...o, price: 361_000n, shares: o.shares + 1 } : o))) }],
  ])('a row with %s ends the series', async (_, between) => {
    expect(await fixedAts({ at: AT_0430 }, { at: AT_0800, ...between }, { at: AT_1012 })).toEqual([AT_1012, AT_1012])
  })

  test.each([
    ['has no take-profit', noTakeProfit],
    ['has a take-profit that is not placed', notPlaced],
    ['cannot be read', 'not json'],
  ])('a day whose every row %s keeps the newest moment', async (_, ordersJson) => {
    expect(await fixedAts({ ordersJson, at: AT_0430 }, { ordersJson, at: AT_1012 })).toEqual([AT_1012, AT_1012])
  })

  test('the judgement of the parts is the judgement of the rows', async () => {
    const d = await setup()
    const takeProfit: IbOrder = { side: 'sell', type: 'limit', kind: 'take-profit', price: 115_000n, shares: 8, remarks: [] }
    const ordersJson = wire([orderDto(takeProfit)])
    await d.repos.ibDayLogRepo.insert(d.row({ ordersJson }))
    await d.repos.ibDayLogRepo.insert(d.row({ kind: 'resend', ordersJson, at: AT_1012 }))
    await backfillDayPlans(d.repos, () => {})
    const [limit] = await d.repos.ibDayPlanRepo.full(d.runId, DAY)
    const bars = [
      { startAt: AT_0800, tradeDate: DAY, session: 'pre' as const, high: 116_000n, close: 110_000n },
      { startAt: nyInstant(DAY, '10:00'), tradeDate: DAY, session: 'regular' as const, high: 114_000n, close: 110_000n },
    ]
    const [sentDay] = sentOrdersOf(await d.repos.ibDayLogRepo.sentForDates(d.runId, [DAY]))
    const fromRows = judgeDay({
      date: DAY, rows: sentDay!.rows, bars, stored: { close: 110_000n, high: 116_000n }, priceSplits: [], ticker: 'TQQQ', before: null,
    }).judgement
    expect(fromRows).toMatchObject({ outcome: 'filled', seen: { by: 'candle', startAt: AT_0800 } })
    expect(ibJudgeTakeProfit({
      limit: { fixedAt: limit!.fixedAt, orders: ordersOf(limit!.ordersJson)! }, bars, high: 116_000n, regularOpenAt: nyInstant(DAY, '09:30'),
    })).toEqual(fromRows)
  })
})

describe('partsOfLogRow', () => {
  const priceOf = async (stateJson: string) => {
    const { row } = await setup()
    const parts = partsOfLogRow({ ...row({ stateJson }), id: 1 } as unknown as IbDayLogRow, AT_0430)
    expect(parts.map((p) => p.part)).toEqual(['limit', 'close'])
    return parts.map((p) => p.price)
  }

  test.each(['premarket', 'regular', 'last-close', 'provisional-close'])('the price of the state keeps the source %s', async (source) => {
    const price = { price: 99_000n, source, at: null, candle: null }
    expect(await priceOf(JSON.stringify({ ref: { price: '99000', source } }))).toEqual([price, price] as never)
  })

  test.each([
    '{}', '{"ref":null}', '{"ref":{"price":"abc","source":"premarket"}}', '{"ref":{"price":99000,"source":"premarket"}}',
    '{"ref":{"price":"99000","source":"tomorrow"}}', 'null', '{',
  ])('a missing or unreadable price is null: %s', async (stateJson) => {
    expect(await priceOf(stateJson)).toEqual([null, null])
  })
})

describe('the start-up step', () => {
  const unplanned = { id: 7, runId: 1, tradeDate: DAY, at: AT_0430 }
  const logRowOf: IbDayLogRow = {
    id: 7, runId: 1, tradeDate: DAY, kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 6,
    createdAt: '2026-12-01 09:30:00', delivery: null, parts: null,
  }

  test('the boot sweeps resolve only once the backfill has, after the other sweeps, and log the count', async () => {
    const { repos, calls } = makeRepos()
    let release = () => {}
    const gate = new Promise<void>((done) => { release = done })
    repos.ibDayLogRepo.unplanned = async () => { calls.push('unplanned'); return [unplanned] }
    repos.ibDayLogRepo.get = async () => logRowOf
    repos.ibDayPlanRepo.backfill = async (parts) => { await gate; return parts.length }
    const log = spyOn(console, 'log')
    let done = false
    const swept = runBootSweeps(repos, now).then(() => { done = true })
    await new Promise((r) => setTimeout(r, 5))
    expect(done).toBe(false)
    release()
    await swept
    expect(calls).toEqual(['sweepDrafts', 'sweepOrphans', 'requeueUnfinished', 'unplanned'])
    expect(log).toHaveBeenCalledWith('[main] ib day plans: 2 parts written')
  })

  test('nothing to write logs nothing', async () => {
    const { repos } = makeRepos()
    const log = spyOn(console, 'log')
    await runBootSweeps(repos, now)
    expect(log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('ib day plans'))).toEqual([])
  })
})
