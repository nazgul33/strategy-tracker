import { describe, test, expect } from 'bun:test'
import { confirmVrPending, listVrPending, previewVrConfirmAll } from '../src/domain/vr/pending'
import type { NewVrFill, NewVrPending } from '../src/domain/vr/repo-types'
import { seedCycle, seedFill } from './vr-http-fixture'
import { setup, code } from './vr-pending-fixture'

type T = Awaited<ReturnType<typeof setup>>

const DAY = '2026-11-09'
const ID = { orderType: '매수', orderedShares: 10, orderPrice: 452_000n, orderTime: '09:31:00' }

const bookedFill = (t: T, over: Partial<NewVrFill> = {}) =>
  t.s.f.repos.vrFillRepo.insert({ runId: t.id, side: 'buy', shares: 4, price: 451_500n, fee: 0, filledOn: DAY, source: 'capture', ...ID, ...over })
const updatesRecord = (t: T, fillId: number, over: { captureId?: number; side?: 'buy' | 'sell'; filledOn?: string } = {}) =>
  t.s.f.repos.vrCaptureShownRepo.insertMany([{ captureId: 8, runId: t.id, filledOn: DAY, side: 'buy', fillId, updates: true, ...over }])
const updatingRow = (t: T, over: Partial<NewVrPending> = {}) => t.seed({ captureId: 8, shares: 10, price: 451_500n, dupPrice: 451_500n, ...ID, ...over })

describe('confirmVrPending: a row that updates a booked fill', () => {
  test('a single confirm of an updating row leaves one fill with the new values', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    const fillId = await confirmVrPending(t.run, pid, t.deps)
    expect(t.s.f.vr.fills).toHaveLength(1)
    expect(t.s.f.vr.fills[0]).toMatchObject({ id: fillId, shares: 10, price: 451_500n, filledOn: DAY, source: 'capture', ...ID })
    expect(fillId).not.toBe(old)
    expect(await t.status(pid)).toBe('confirmed')
  })

  test('a row whose date was not read updates nothing, so a dated sibling of the same stem takes the record', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const undated = await updatingRow(t, { dateRead: false })
    const dated = await updatingRow(t)
    const rows = await listVrPending(t.run, t.deps)
    expect(rows.find((r) => r.id === undated)!.updatesFill).toBeNull()
    expect(rows.find((r) => r.id === dated)!.updatesFill).toEqual({ id: old, shares: 4 })
  })

  test('a market order (no order price) is found by its identity too', async () => {
    const t = await setup()
    const old = await bookedFill(t, { orderPrice: null, orderType: '매수/시장가' })
    await updatesRecord(t, old)
    const pid = await updatingRow(t, { orderPrice: null, orderType: '매수/시장가' })
    expect((await listVrPending(t.run, t.deps)).find((r) => r.id === pid)!.updatesFill).toEqual({ id: old, shares: 4 })
    const other = await updatingRow(t, { orderPrice: null, orderType: '매수/시장가', orderTime: '09:32:00' })
    expect((await listVrPending(t.run, t.deps)).find((r) => r.id === other)!.updatesFill).toBeNull()
  })

  test('the list says which fill the row updates', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    const plain = await t.seed({ captureId: 8, shares: 2, price: 436_600n }, false)
    const rows = await listVrPending(t.run, t.deps)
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
    const rows = await listVrPending(t.run, t.deps)
    expect(rows.filter((r) => [otherIdentity, otherCapture, otherSide].includes(r.id)).map((r) => r.updatesFill)).toEqual([null, null, null])
    await confirmVrPending(t.run, otherIdentity, t.deps)
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([4, 10])
  })

  test('a record of an edited fill (another identity now) is not an update', async () => {
    const t = await setup()
    const old = await bookedFill(t, { orderTime: '09:40:00' })
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    expect((await listVrPending(t.run, t.deps)).find((r) => r.id === pid)!.updatesFill).toBeNull()
    await confirmVrPending(t.run, pid, t.deps)
    expect(t.s.f.vr.fills).toHaveLength(2)
  })

  test('when the updated fill is gone the row books as a new fill', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    await t.s.f.repos.vrFillRepo.deleteById(t.id, old)
    expect((await listVrPending(t.run, t.deps)).find((r) => r.id === pid)!.updatesFill).toBeNull()
    await confirmVrPending(t.run, pid, t.deps)
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([10])
  })

  test('the books check sees the set without the updated fill', async () => {
    const t = await setup()
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-01')
    const old = await bookedFill(t, { side: 'sell', shares: 4 })
    await updatesRecord(t, old, { side: 'sell' })
    const pid = await updatingRow(t, { side: 'sell', shares: 8 })
    await confirmVrPending(t.run, pid, t.deps)
    expect(t.s.f.vr.fills.map((f) => [f.side, f.shares])).toEqual([['buy', 10], ['sell', 8]])
  })

  test('a refusal on the final set of fills leaves the old fill and the row as they were', async () => {
    const t = await setup()
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-01')
    const old = await bookedFill(t, { side: 'sell', shares: 4 })
    await updatesRecord(t, old, { side: 'sell' })
    const pid = await updatingRow(t, { side: 'sell', shares: 11 })
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('vr-negative-shares')
    expect(t.s.f.vr.fills.map((f) => f.id)).toContain(old)
    expect(t.s.f.vr.fills).toHaveLength(2)
    expect(await t.status(pid)).toBe('pending')
  })

  test('two captures that update one fill: the list, the preview and the single confirm agree for both rows', async () => {
    const fresh = async () => {
      const t = await setup()
      await seedCycle(t.s, t.id)
      const old = await bookedFill(t)
      await updatesRecord(t, old, { captureId: 8 })
      await updatesRecord(t, old, { captureId: 9 })
      const r8 = await updatingRow(t, { shares: 6 })
      const r9 = await updatingRow(t, { captureId: 9, shares: 8 })
      return { t, old, r8, r9 }
    }
    const { t, old, r8, r9 } = await fresh()
    const rows = await listVrPending(t.run, t.deps)
    expect(rows.map((r) => [r.id, r.updatesFill])).toEqual([[r8, { id: old, shares: 4 }], [r9, { id: old, shares: 4 }]])
    const preview = await previewVrConfirmAll(t.run, t.deps)
    expect(preview.book.map((r) => [r.id, r.updatesFill])).toEqual([[r9, { id: old, shares: 4 }]])
    for (const pick of ['r8', 'r9'] as const) {
      const f = await fresh()
      await confirmVrPending(f.t.run, f[pick], f.t.deps)
      expect(f.t.s.f.vr.fills.map((x) => x.shares)).toEqual([pick === 'r8' ? 6 : 8])
    }
  })

  test('the seen guard still refuses a changed mark', async () => {
    const t = await setup()
    const old = await bookedFill(t)
    await updatesRecord(t, old)
    const pid = await updatingRow(t)
    expect(await code(confirmVrPending(t.run, pid, t.deps, { marked: false }))).toBe('vr-pending-changed')
    expect(t.s.f.vr.fills.map((f) => f.id)).toEqual([old])
    await confirmVrPending(t.run, pid, t.deps, { marked: true })
    expect(t.s.f.vr.fills).toHaveLength(1)
  })
})
