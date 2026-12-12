import { describe, test, expect } from 'bun:test'
import { confirmVrPending, editVrPending, listVrPending } from '../src/domain/vr/pending'
import { vrShownMarks } from '../src/domain/vr/pending-dups'
import type { VrFillRow, VrPendingRow } from '../src/domain/vr/repo-types'
import { seedFill } from './vr-http-fixture'
import { setup } from './vr-pending-fixture'

const dupOf = async (t: Awaited<ReturnType<typeof setup>>, pid: number) => (await listVrPending(t.run, t.deps)).find((r) => r.id === pid)!.dupPrice

describe('the marks the list shows', () => {
  test('a fill typed after the row arrived marks it', async () => {
    const t = await setup()
    const pid = await t.seed({ orderPrice: 460_000n })
    expect(await dupOf(t, pid)).toBeNull()
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-09')
    expect(await dupOf(t, pid)).toBe(451_500n)
  })

  test('a row confirmed from the same screenshot does not mark its sibling rungs', async () => {
    const t = await setup()
    const first = await t.seed({ shares: 3, price: 451_500n, orderPrice: 451_500n })
    const sibling = await t.seed({ shares: 3, price: 451_500n, orderPrice: 451_500n }, false)
    await confirmVrPending(t.run, first, t.deps)
    expect(t.s.f.vr.fills).toHaveLength(1)
    expect(await dupOf(t, sibling)).toBeNull()
  })

  test('a booked fill of another screenshot still marks, and a second booked fill beyond the confirmed one marks too', async () => {
    const t = await setup()
    const first = await t.seed({ shares: 3, orderPrice: 451_500n })
    const sibling = await t.seed({ shares: 3, orderPrice: 451_500n }, false)
    await confirmVrPending(t.run, first, t.deps)
    expect(await dupOf(t, sibling)).toBeNull()
    await seedFill(t.s, t.id, 'buy', 3, 451_500n, 0, '2026-11-09')
    expect(await dupOf(t, sibling)).toBe(451_500n)
  })

  test('an edited row equal to a booked fill is shown marked', async () => {
    const t = await setup()
    await seedFill(t.s, t.id, 'buy', 4, 443_900n, 0, '2026-11-09')
    const pid = await t.seed({ shares: 10, price: 451_500n })
    expect(await dupOf(t, pid)).toBeNull()
    await editVrPending(t.run, pid, { side: 'buy', shares: 4, price: '44.39', filledOn: '2026-11-09' }, t.deps)
    expect(await dupOf(t, pid)).toBe(443_900n)
  })

  test('a stored mark is kept as it is', async () => {
    const t = await setup()
    const pid = await t.seed({ dupPrice: 400_000n })
    expect(await dupOf(t, pid)).toBe(400_000n)
  })
})

describe('vrShownMarks', () => {
  const pending = (over: Partial<VrPendingRow> = {}): VrPendingRow => ({
    id: 1, runId: 5, captureId: 7, side: 'buy', shares: 10, price: 451_500n, fee: null, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null,
    orderType: null, orderedShares: null, orderTime: null, status: 'pending', createdAt: '2026-11-10 00:00:00', ...over,
  })
  const booked = (id: number, over: Partial<VrFillRow> = {}): VrFillRow =>
    ({ id, runId: 5, side: 'buy', shares: 10, price: 451_500n, fee: 0, filledOn: '2026-11-09', source: 'manual', orderPrice: null, orderType: null, orderedShares: null, orderTime: null, createdAt: '2026-11-10 00:00:00', ...over })

  test('a row the matcher would drop shows its own price; one with no booked entry shows null', () => {
    const marks = vrShownMarks([pending({ id: 1 }), pending({ id: 2, shares: 99 })], [booked(1)], [], '2026-11-10')
    expect(marks.get(1)).toBe(451_500n)
    expect(marks.get(2)).toBeNull()
  })

  test('each confirmed row of the same capture excludes at most one booked fill', () => {
    const confirmed = pending({ id: 9, status: 'confirmed' })
    const twoBooked = vrShownMarks([pending()], [booked(1), booked(2)], [confirmed], '2026-11-10')
    expect(twoBooked.get(1)).toBe(451_500n)
    const oneBooked = vrShownMarks([pending()], [booked(1)], [confirmed], '2026-11-10')
    expect(oneBooked.get(1)).toBeNull()
  })

  test('a confirmed row of another capture excludes nothing', () => {
    const confirmed = pending({ id: 9, status: 'confirmed', captureId: 8 })
    expect(vrShownMarks([pending()], [booked(1)], [confirmed], '2026-11-10').get(1)).toBe(451_500n)
  })
})
