import { describe, expect, test } from 'bun:test'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { dayChange } from '../src/domain/ib/day-change'
import { loadIbDetail, setIbStatus } from '../src/domain/ib/runs'
import { IB_PREV, IB_TODAY, ibFill } from './ib-day-fixture'
import { fixedDay, holdingDay, insertLimitOnly } from './ib-plan-fixture'

const TAKE_PROFIT: IbOrder = { side: 'sell', type: 'limit', kind: 'take-profit', price: 115_000n, shares: 8, remarks: [] }

describe('the run detail\'s fixed day', () => {
  test('the detail carries both parts as fixed, although the books moved', async () => {
    const { f, run, runId, view } = await fixedDay()
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    const d = await loadIbDetail(run, view)
    expect(d.fixed!.parts[0]!.orders).toMatchObject([{ kind: 'take-profit', price: 115_000n, shares: 8 }])
    expect(d.fixed!.differs).toEqual(['limit', 'close'])
    expect(d.plan.orders.at(-1)).toMatchObject({ price: 111_200n, shares: 12 })
  })

  test('differs is the notice\'s answer, and sent follows it', async () => {
    const { f, run, runId, view, plans } = await fixedDay()
    const same = await loadIbDetail(run, view)
    expect(await dayChange(run, plans)).toBeNull()
    expect(same).toMatchObject({ fixed: { date: IB_TODAY, differs: [], cancelled: null }, sent: 'same' })
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    const change = await dayChange(run, plans)
    const d = await loadIbDetail(run, view)
    expect(d.fixed!.differs).toEqual(change!.differs)
    expect(d.fixed!.differs.length).toBeGreaterThan(0)
    expect(d.sent).toBe('differs')
  })

  test('each part carries the price it was fixed at and its moment', async () => {
    const { run, view } = await fixedDay()
    const { parts } = (await loadIbDetail(run, view)).fixed!
    expect(parts.map((p) => p.part)).toEqual(['limit', 'close'])
    for (const p of parts) expect(p).toMatchObject({ price: { price: 101_000n, source: 'premarket' }, fixedAt: expect.any(Number) })
  })

  test('on the wire the prices are decimal strings', async () => {
    const { runId, req } = await fixedDay()
    const { body } = await req('GET', `/api/ib/runs/${runId}`)
    expect(body.fixed.parts[0]).toMatchObject({ part: 'limit', orders: [{ price: '115000', shares: 8 }], price: { price: '101000' } })
  })

  test('a day with only the limit part shows that part', async () => {
    const { f, run, runId, view } = await holdingDay()
    await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [TAKE_PROFIT] })
    expect((await loadIbDetail(run, view)).fixed!.parts.map((p) => p.part)).toEqual(['limit'])
  })

  test('a part that cannot be read carries no orders and differs', async () => {
    const { f, run, view } = await fixedDay()
    f.ib.plans.find((p) => p.part === 'close')!.ordersJson = '{'
    const d = await loadIbDetail(run, view)
    expect(d.fixed!.parts.map((p) => p.orders === null)).toEqual([false, true])
    expect(d.fixed!.differs).toEqual(['close'])
    expect(d.sent).toBe('differs')
  })

  test('no part: fixed is null and sent is none', async () => {
    const { run, view } = await holdingDay()
    expect(await loadIbDetail(run, view)).toMatchObject({ fixed: null, sent: 'none' })
  })

  test('a paused run\'s day is held against no plan: nothing differs, and sent keeps its old answer', async () => {
    const { f, run, runId, view } = await fixedDay()
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    expect(await loadIbDetail(run, view)).toMatchObject({ fixed: { differs: [], cancelled: null }, sent: 'differs', plan: { blocked: 'paused' } })
  })

  test('a day cancelled by a split: fixed.cancelled names the cause, sent is none', async () => {
    const { f, run, runId, view } = await fixedDay()
    await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
    const d = await loadIbDetail(run, view)
    expect(d).toMatchObject({ fixed: { cancelled: { cause: 'split', splitOn: IB_TODAY }, differs: [] }, sent: 'none', plan: { blocked: 'cancelled' } })
    expect(d.fixed!.parts.map((p) => p.part)).toEqual(['limit', 'close'])
  })

  test('a day cancelled by the owner\'s pause keeps its cause after his resume the same day', async () => {
    const { run, view, plans } = await fixedDay()
    await setIbStatus(run, 'paused', plans)
    expect(await loadIbDetail(run, view)).toMatchObject({ fixed: { cancelled: { cause: 'pause' }, differs: [] }, sent: 'none' })
    expect(await setIbStatus(run, 'active', plans)).toBe('ok')
    expect(await loadIbDetail(run, view)).toMatchObject({ fixed: { cancelled: { cause: 'pause' }, differs: [] }, sent: 'none', plan: { blocked: 'cancelled' } })
  })
})
