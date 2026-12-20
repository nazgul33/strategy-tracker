import { describe, test, expect } from 'bun:test'
import type { NewVrFill, NewVrPending } from '../src/domain/vr/repo-types'
import { pendingViews } from '../src/domain/vr/pending-support'
import { seedFill } from './vr-http-fixture'
import { pressTools } from './vr-confirm-checked-fixture'
import { setup } from './vr-pending-fixture'

type T = Awaited<ReturnType<typeof setup>>

const DAY = '2026-11-09'
const ID = { orderType: '매수', orderedShares: 10, orderPrice: 452_000n, orderTime: '09:31:00' }

const pressOf = (t: T) => pressTools({ run: t.run, runId: t.id, repos: t.s.f.repos, deps: t.deps })
const bookedFill = (t: T, over: Partial<NewVrFill> = {}) =>
  t.s.f.repos.vrFillRepo.insert({ runId: t.id, side: 'buy', shares: 4, price: 451_500n, fee: 0, filledOn: DAY, source: 'capture', ...ID, ...over })
const viewsOf = async (t: T) => pendingViews(t.id, await t.s.f.repos.vrPendingRepo.listForRun(t.id, 'pending'), t.deps)
const updatesRecord = (t: T, fillId: number, over: { captureId?: number; side?: 'buy' | 'sell'; filledOn?: string } = {}) =>
  t.s.f.repos.vrCaptureShownRepo.insertMany([{ captureId: 8, runId: t.id, filledOn: DAY, side: 'buy', fillId, updates: true, ...over }])
const updatingRow = (t: T, over: Partial<NewVrPending> = {}) => t.seed({ captureId: 8, shares: 10, price: 451_500n, dupPrice: 451_500n, ...ID, ...over })

describe('a row that updates a booked fill', () => {
  test('booking an updating row leaves one fill with the new values', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    await pressOf(t).pressRows([pid])
    expect(t.s.f.vr.fills).toHaveLength(1)
    const fillId = t.s.f.vr.fills[0]!.id
    expect(t.s.f.vr.fills[0]).toMatchObject({ shares: 10, price: 451_500n, filledOn: DAY, source: 'capture', ...ID })
    expect(fillId).not.toBe(old)
    expect(await t.status(pid)).toBe('confirmed')
  })

  test('a row whose date was not read updates nothing, so a dated sibling of the same stem takes the record', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const undated = await updatingRow(t, { dateRead: false })
    const dated = await updatingRow(t)
    const rows = await pressOf(t).shownRows()
    expect(rows.find((r) => r.id === undated)!.updatesFill).toBeNull()
    expect(rows.find((r) => r.id === dated)!.updatesFill).toEqual({ id: old, shares: 4 })
  })

  test('a market order (no order price) is found by its identity too', async () => {
    const t = await setup()
    const old = await bookedFill(t, { orderPrice: null, orderType: '매수/시장가' })
    await updatesRecord(t, old)
    const pid = await updatingRow(t, { orderPrice: null, orderType: '매수/시장가' })
    expect((await pressOf(t).shownRows()).find((r) => r.id === pid)!.updatesFill).toEqual({ id: old, shares: 4 })
    const other = await updatingRow(t, { orderPrice: null, orderType: '매수/시장가', orderTime: '09:32:00' })
    expect((await pressOf(t).shownRows()).find((r) => r.id === other)!.updatesFill).toBeNull()
  })

  test('the view says which fill the row updates', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    const plain = await t.seed({ captureId: 8, shares: 2, price: 436_600n }, false)
    const rows = await pressOf(t).shownRows()
    expect(rows.find((r) => r.id === pid)!.updatesFill).toEqual({ id: old, shares: 4 })
    expect(rows.find((r) => r.id === plain)!.updatesFill).toBeNull()
  })

  test('a row of another identity, capture, day or side does not take the fill', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const otherIdentity = await updatingRow(t, { orderTime: '09:32:00' })
    const otherCapture = await updatingRow(t, { captureId: 9 })
    const otherSide = await updatingRow(t, { side: 'sell' })
    const rows = await pressOf(t).shownRows()
    expect(rows.filter((r) => [otherIdentity, otherSide].includes(r.id)).map((r) => r.updatesFill)).toEqual([null, null])
    const views = await viewsOf(t)
    expect(views.filter((v) => [otherIdentity, otherCapture, otherSide].includes(v.id)).map((v) => v.updatesFill)).toEqual([null, null, null])
    await pressOf(t).pressRows([otherIdentity])
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([4, 10])
  })

  test('two captures that update one fill: each capture\'s row is the updating row of its own record', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old, { captureId: 8 })
    await updatesRecord(t, old, { captureId: 9 })
    const r8 = await updatingRow(t, { shares: 6 })
    const r9 = await updatingRow(t, { captureId: 9, shares: 8 })
    expect((await viewsOf(t)).map((v) => [v.id, v.updatesFill])).toEqual([[r8, { id: old, shares: 4 }], [r9, { id: old, shares: 4 }]])
  })

  test('a record of an edited fill (another identity now) is not an update', async () => {
    const t = await setup()
    const old = await bookedFill(t, { orderTime: '09:40:00' })
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    expect((await pressOf(t).shownRows()).find((r) => r.id === pid)!.updatesFill).toBeNull()
    await pressOf(t).pressRows([pid])
    expect(t.s.f.vr.fills).toHaveLength(2)
  })

  test('when the updated fill is gone the row books as a new fill', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    await t.s.f.repos.vrFillRepo.deleteById(t.id, old)
    expect((await pressOf(t).shownRows()).find((r) => r.id === pid)!.updatesFill).toBeNull()
    await pressOf(t).pressRows([pid])
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([10])
  })

  test('the books check sees the set without the updated fill', async () => {
    const t = await setup()
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-01')
    const old = await bookedFill(t, { side: 'sell', shares: 4 })
    await updatesRecord(t, old, { side: 'sell' })
    const pid = await updatingRow(t, { side: 'sell', shares: 8 })
    await pressOf(t).pressRows([pid])
    expect(t.s.f.vr.fills.map((f) => [f.side, f.shares])).toEqual([['buy', 10], ['sell', 8]])
  })

  test('a refusal on the final set of fills leaves the old fill and the row as they were', async () => {
    const t = await setup()
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-01')
    const old = await bookedFill(t, { side: 'sell', shares: 4 })
    await updatesRecord(t, old, { side: 'sell' })
    const pid = await updatingRow(t, { side: 'sell', shares: 11 })
    const res = await pressOf(t).press({ [`${DAY}:sell`]: { take: [`L${pid}`], delete: [`R${old}`] } })
    expect(res.days).toMatchObject([{ status: 'refused', error: 'vr-negative-shares', booked: 0, deleted: 0 }])
    expect(res.days[0]!.refused).toEqual([
      { key: `R${old}`, error: 'pending-day-held', by: `L${pid}` },
      { key: `L${pid}`, error: 'vr-negative-shares' },
    ])
    expect(t.s.f.vr.fills.map((f) => f.id)).toContain(old)
    expect(t.s.f.vr.fills).toHaveLength(2)
    expect(await t.status(pid)).toBe('pending')
  })
})
