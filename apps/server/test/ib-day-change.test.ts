import { describe, expect, test } from 'bun:test'
import { dayChange } from '../src/domain/ib/day-change'
import { dayAgainst, differsFrom, storedDaysOf } from '../src/domain/ib/day-plan'
import { logContextOf, logStanding, wire } from '../src/domain/ib/day-log'
import { loadIbParts } from '../src/domain/ib/load'
import { orderDto } from '../src/domain/ib/order-wire'
import type { IbDayPartRow } from '../src/domain/ib/repo-types'
import { patchIbSettings } from '../src/domain/ib/runs'
import { order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibFill } from './ib-day-fixture'
import { fixedDay, holdingDay, insertLimitOnly, stateOfDay } from './ib-plan-fixture'

const TAKE_PROFIT = order('sell', 'limit', 'take-profit', 115_000n, 8)

describe('dayChange', () => {
  test('nothing changed: no difference', async () => {
    const { run, plans } = await fixedDay()
    expect(await dayChange(run, plans)).toBeNull()
  })

  test('a late fill dated yesterday moves both parts', async () => {
    const { f, runId, run, plans } = await fixedDay()
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    const c = (await dayChange(run, plans))!
    expect(c.differs).toEqual(['limit', 'close'])
    expect(c.plan.orders.at(-1)).toMatchObject({ kind: 'take-profit', price: 111_200n, shares: 12 })
    expect(f.ib.logs).toHaveLength(1)
    expect(f.ib.plans).toHaveLength(2)
  })

  test('a setting that moves only the buys leaves the limit part the same', async () => {
    const { runId, run, plans } = await fixedDay()
    await patchIbSettings(runId, { ladderMaxRows: 2 }, plans)
    expect((await dayChange(run, plans))!.differs).toEqual(['close'])
  })

  test('today\'s own fills never move today\'s plan', async () => {
    const { f, runId, run, plans } = await fixedDay()
    await ibFill(f, runId, 'sell', 8, 115_000n, IB_TODAY)
    expect(await dayChange(run, plans)).toBeNull()
  })

  test('a sale booked yesterday that ends the cycle differs', async () => {
    const { f, runId, run, plans } = await fixedDay()
    await ibFill(f, runId, 'sell', 10, 115_000n, IB_PREV)
    const c = (await dayChange(run, plans))!
    expect([c.cycleSeq, c.differs]).toEqual([2, ['limit', 'close']])
  })

  test('blocked by a split or a missing close: no answer', async () => {
    const split = await fixedDay()
    await ibFill(split.f, split.runId, 'buy', 5, 90_000n, IB_PREV)
    await split.f.repos.priceSplitPendingRepo.put([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false }])
    expect(await dayChange(split.run, split.plans)).toBeNull()

    const noClose = await fixedDay()
    await ibFill(noClose.f, noClose.runId, 'buy', 5, 90_000n, IB_PREV)
    noClose.f.priceHistory.splice(noClose.f.priceHistory.findIndex((r) => r.tradeDate === IB_PREV), 1)
    expect(await dayChange(noClose.run, noClose.plans)).toBeNull()
  })

  test('a paused run gets no answer', async () => {
    const { f, runId, plans } = await fixedDay()
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    expect(await dayChange((await f.repos.ibRunRepo.get(runId))!, plans)).toBeNull()
  })

  // A paused plan is blocked `paused`, but a finished cycle is told whatever the block: only the status check answers null here.
  test('a paused run whose sale ended the cycle gets no answer', async () => {
    const { f, runId, plans } = await fixedDay()
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    await ibFill(f, runId, 'sell', 10, 115_000n, IB_PREV)
    expect(await dayChange((await f.repos.ibRunRepo.get(runId))!, plans)).toBeNull()
  })

  test('a stored day with no cycle number is compared on its orders alone', async () => {
    const { f, run, plans } = await fixedDay()
    for (const p of f.ib.plans) p.cycleSeq = null
    expect(await dayChange(run, plans)).toBeNull()
  })

  test('no part, or a cancel mark: no answer', async () => {
    const a = await holdingDay()
    expect(await dayChange(a.run, a.plans)).toBeNull()
    const b = await fixedDay()
    await ibFill(b.f, b.runId, 'buy', 5, 90_000n, IB_PREV)
    await b.f.repos.ibDayCancelRepo.put(b.runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
    expect(await dayChange(b.run, b.plans)).toBeNull()
  })

  test('a day with only the limit part is compared on that part alone', async () => {
    const { f, run, runId, plans } = await holdingDay()
    await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [TAKE_PROFIT], state: await stateOfDay(run, plans) })
    await patchIbSettings(runId, { ladderMaxRows: 2 }, plans)
    expect(await dayChange(run, plans)).toBeNull()
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    expect((await dayChange(run, plans))!.differs).toEqual(['limit'])
  })
})

const row = (part: 'limit' | 'close', tradeDate: string, ordersJson: string): IbDayPartRow =>
  ({ id: part === 'limit' ? 1 : 2, runId: 1, tradeDate, part, cycleSeq: 1, ordersJson, price: null, engineVersion: 6, fixedAt: 10 })

test('stored days ascend, leave out the cancelled ones, and an unreadable part differs from any plan', () => {
  const text = wire([orderDto(TAKE_PROFIT)])
  const days = storedDaysOf([row('limit', IB_TODAY, text), row('close', IB_TODAY, '{not json'), row('limit', IB_PREV, text), row('limit', '2026-12-04', text)], ['2026-12-04'])
  expect(days.map((d) => [d.tradeDate, d.orders?.length ?? null])).toEqual([[IB_PREV, 1], [IB_TODAY, null]])
  expect(days[0]!.close).toBeNull()
  expect(dayAgainst(days[1]!, [TAKE_PROFIT])).toEqual(['close'])
})

test('another cycle or a cycle that looks finished differs in every part, whatever the orders say', () => {
  const [day] = storedDaysOf([row('limit', IB_TODAY, wire([orderDto(TAKE_PROFIT)])), row('close', IB_TODAY, '[]')])
  const same = { blocked: null, orders: [TAKE_PROFIT] }
  expect(differsFrom(day!, same, 1)).toEqual([])
  expect(differsFrom(day!, same, 2)).toEqual(['limit', 'close'])
  for (const blocked of ['unsettled', 'no-funds'] as const) expect(differsFrom(day!, { ...same, blocked }, 1)).toEqual(['limit', 'close'])
  expect(differsFrom(day!, { blocked: 'no-close', orders: [] }, 1)).toEqual([])
  expect(differsFrom({ ...day!, cycleSeq: null }, same, 2)).toEqual([])
})

test('a row of a notice is not checkable', async () => {
  const { f, run } = await fixedDay()
  const ctx = logContextOf(await loadIbParts(run, f.repos, IB_TODAY))
  const sent = f.ib.logs.at(-1)!
  expect(logStanding(sent, ctx).checkable).toBe(true)
  for (const kind of ['changed', 'cancelled'] as const) expect(logStanding({ ...sent, kind }, ctx).checkable).toBe(false)
})
