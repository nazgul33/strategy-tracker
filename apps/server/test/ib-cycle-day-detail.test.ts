import { describe, expect, test } from 'bun:test'
import { IB_ENGINE_VERSION, type IbOrder } from '@st/strategies/infinite-buying'
import { cycleDayDetail } from '../src/domain/ib/cycle-day-detail'
import { logContextOf, logDto } from '../src/domain/ib/day-log'
import { orderDto } from '../src/domain/ib/order-wire'
import { fillDto } from '../src/domain/ib/entry-views'
import { assumedDayViews } from '../src/domain/ib/assumed-views'
import { A_DAY, A_NEXT, DAY_ORDERS, assumedOf, assumedSetup, latestCycle } from './ib-assumed-fixture'
import { nyAt } from './ib-candles-fixture'
import { insertLogRow } from './ib-plan-fixture'

const ROW = { engineVersion: IB_ENGINE_VERSION, explainJson: '[]', stateJson: '{"cycleSeq":1}' }

/** Fill of 100 shares on 12-01, orders sent on `A_DAY` at 04:30 and (as a resend) at 11:00, and a provisional row after them. */
async function setup() {
  const s = await assumedSetup()
  await s.fill('buy', 100, 315_000n, '2026-12-01')
  const log = (kind: 'morning' | 'resend' | 'provisional', hhmm: string, orders: IbOrder[] = DAY_ORDERS) => insertLogRow(s.f.repos, {
    runId: s.runId, tradeDate: A_DAY, kind, ordersJson: JSON.stringify(orders.map(orderDto)), at: nyAt(A_DAY, hhmm), ...ROW,
  })
  const ids = { morning: await log('morning', '04:30'), resend: await log('resend', '11:00'), provisional: await log('provisional', '13:00', []) }
  const rows = (date: string) => s.f.repos.ibDayLogRepo.listForDate(s.runId, date)
  const stored = async (date: string) => ({ parts: await s.f.repos.ibDayPlanRepo.forDates(s.runId, [date]), cancel: await s.f.repos.ibDayCancelRepo.get(s.runId, date) })
  return { s, ids, rows, stored }
}

describe('cycleDayDetail', () => {
  test('the rows of the date, ascending, with at, head the newest sent row, checkable as logDto says', async () => {
    const { s, ids, rows, stored: storedOf } = await setup()
    await s.close(A_DAY, 310_200n)
    const parts = await s.partsAt(A_NEXT)
    const stored = await rows(A_DAY)
    const detail = cycleDayDetail(parts, stored, await storedOf(A_DAY), latestCycle(parts), A_DAY)!
    expect(detail.rows.map((r) => [r.id, r.kind, r.at])).toEqual([[ids.morning, 'morning', nyAt(A_DAY, '04:30')], [ids.resend, 'resend', nyAt(A_DAY, '11:00')], [ids.provisional, 'provisional', nyAt(A_DAY, '13:00')]])
    expect(detail.headId).toBe(ids.resend)
    expect(detail.rows[0]).toEqual({ ...logDto(stored[0]!, logContextOf(parts)), at: nyAt(A_DAY, '04:30') })
    expect(detail.rows.every((r) => r.checkable)).toBe(true)
    expect(detail).toMatchObject({ date: A_DAY, cycleSeq: 1, notCountedYet: false })
  })

  test('an open assumed day of the latest cycle: assumed is its view, open true', async () => {
    const { s, rows, stored } = await setup()
    await s.close(A_DAY, 310_200n, 318_000n)
    const parts = await s.partsAt(A_NEXT)
    const detail = cycleDayDetail(parts, await rows(A_DAY), await stored(A_DAY), latestCycle(parts), A_DAY)!
    const view = assumedDayViews(assumedOf(parts), '2026-12-09').find((v) => v.date === A_DAY)
    expect(detail.assumed).toEqual(view!)
    expect(detail.open).toBe(true)
    expect(detail.assumed!.rows.map((r) => r.outcome)).toEqual(['filled', 'not-filled', 'not-filled', 'uncertain'])
    expect(detail.fills).toEqual([])
  })

  test('a settled day: assumed null, fills listed ascending id with fillDto', async () => {
    const { s, rows, stored } = await setup()
    await s.close(A_DAY, 310_200n)
    const id1 = await s.fill('buy', 12, 310_200n, A_DAY, 'main')
    const id2 = await s.fill('buy', 12, 305_500n, A_DAY, 'average')
    const parts = await s.partsAt(A_NEXT)
    const detail = cycleDayDetail(parts, await rows(A_DAY), await stored(A_DAY), latestCycle(parts), A_DAY)!
    expect(detail.assumed).toBeNull()
    expect(detail.open).toBe(false)
    expect(detail.fills.map((f) => f.id)).toEqual([id1, id2])
    expect(detail.fills[0]).toEqual(fillDto(parts.fills.find((f) => f.id === id1)!, parts.cycles))
    expect(detail.fills[0]).toMatchObject({ side: 'buy', shares: 12, price: 310_200n, orderKind: 'main', cycleSeq: 1 })
  })

  test('the day not counted yet', async () => {
    const { s, rows, stored } = await setup()
    await s.close(A_DAY, 310_200n)
    await s.sent(A_NEXT, DAY_ORDERS)
    const parts = await s.partsAt('2026-12-09')
    const detail = cycleDayDetail(parts, await rows(A_NEXT), await stored(A_NEXT), latestCycle(parts), A_NEXT)!
    expect(detail).toMatchObject({ assumed: null, open: false, notCountedYet: true })
  })

  test('fixed: the stored parts of the day with no difference named, and the cause of its cancel; null with neither', async () => {
    const { s, rows, stored } = await setup()
    await s.fill('buy', 1, 310_200n, '2026-12-03', 'main')
    const parts = await s.partsAt(A_NEXT)
    const detailOf = async (date: string) => cycleDayDetail(parts, await rows(date), await stored(date), latestCycle(parts), date)!
    const fixed = (await detailOf(A_DAY)).fixed!
    expect(fixed).toMatchObject({ date: A_DAY, differs: [], cancelled: null })
    expect(fixed.parts.map((p) => [p.part, p.orders!.length, p.fixedAt])).toEqual([['limit', 1, nyAt(A_DAY, '04:30')], ['close', 3, nyAt(A_DAY, '04:30')]])
    expect((await detailOf('2026-12-03')).fixed).toBeNull()
    await s.f.repos.ibDayCancelRepo.put(s.runId, A_DAY, { cause: 'split', splitOn: A_DAY })
    expect((await detailOf(A_DAY)).fixed).toMatchObject({ differs: [], cancelled: { cause: 'split', splitOn: A_DAY } })
  })

  test('a date that is no day of the cycle: null', async () => {
    const { s, rows, stored } = await setup()
    const parts = await s.partsAt(A_NEXT)
    expect(cycleDayDetail(parts, await rows('2026-12-03'), await stored('2026-12-03'), latestCycle(parts), '2026-12-03')).toBeNull()
    // Rows of a date that belong to another cycle are not the cycle's day.
    const cycle = latestCycle(parts)
    expect(cycleDayDetail(parts, await rows(A_DAY), await stored(A_DAY), { ...cycle, id: 99, seq: 2, startDate: '2026-12-09' }, A_DAY)).toBeNull()
  })
})
