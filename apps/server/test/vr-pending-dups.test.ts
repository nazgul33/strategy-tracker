import { describe, test, expect } from 'bun:test'
import { editVrPending } from '../src/domain/vr/pending'
import { vrShownMarks, withoutConfirmed } from '../src/domain/vr/pending-dups'
import type { VrFillRow, VrPendingRow } from '../src/domain/vr/repo-types'
import { pressTools } from './vr-confirm-checked-fixture'
import { seedFill } from './vr-http-fixture'
import { setup } from './vr-pending-fixture'

const pressOf = (t: Awaited<ReturnType<typeof setup>>) => pressTools({ run: t.run, runId: t.id, repos: t.s.f.repos, deps: t.deps })
const dupOf = async (t: Awaited<ReturnType<typeof setup>>, pid: number) => (await pressOf(t).shownRows()).find((r) => r.id === pid)!.dupPrice

describe('the marks the view shows', () => {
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
    await pressOf(t).pressRows([first])
    expect(t.s.f.vr.fills).toHaveLength(1)
    expect(await dupOf(t, sibling)).toBeNull()
  })

  test('a booked fill of another screenshot still marks, and a second booked fill beyond the confirmed one marks too', async () => {
    const t = await setup()
    const first = await t.seed({ shares: 3, orderPrice: 451_500n })
    const sibling = await t.seed({ shares: 3, orderPrice: 451_500n }, false)
    await pressOf(t).pressRows([first])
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
    id: 1, runId: 5, captureId: 7, side: 'buy', shares: 10, price: 451_500n, fee: null, filledOn: '2026-11-09', dateRead: true, dupPrice: null, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null, orderPrice: null,
    orderType: null, orderedShares: null, orderTime: null, status: 'pending', createdAt: '2026-11-10 00:00:00', ...over,
  })
  const booked = (id: number, over: Partial<VrFillRow> = {}): VrFillRow =>
    ({ id, runId: 5, side: 'buy', shares: 10, price: 451_500n, fee: 0, filledOn: '2026-11-09', source: 'manual', orderPrice: null, orderType: null, orderedShares: null, orderTime: null, createdAt: '2026-11-10 00:00:00', ...over })

  test('a row the matcher would drop shows its own price; one with no booked entry shows null', () => {
    const marks = vrShownMarks([pending({ id: 1 }), pending({ id: 2, shares: 99, price: 400_000n })], [booked(1)], [], '2026-11-10')
    expect(marks.get(1)?.price).toBe(451_500n)
    expect(marks.get(2) ?? null).toBeNull()
  })

  test('the same price and other shares as a booked fill is marked with its price (mark C-prime)', () => {
    expect(vrShownMarks([pending({ id: 2, shares: 99 })], [booked(1)], [], '2026-11-10').get(2)?.price).toBe(451_500n)
  })

  test('each confirmed row of the same capture excludes at most one booked fill', () => {
    const confirmed = pending({ id: 9, status: 'confirmed' })
    const twoBooked = vrShownMarks([pending()], [booked(1), booked(2)], [confirmed], '2026-11-10')
    expect(twoBooked.get(1)?.price).toBe(451_500n)
    const oneBooked = vrShownMarks([pending()], [booked(1)], [confirmed], '2026-11-10')
    expect(oneBooked.get(1) ?? null).toBeNull()
  })

  test('a confirmed row of another capture excludes nothing', () => {
    const confirmed = pending({ id: 9, status: 'confirmed', captureId: 8 })
    expect(vrShownMarks([pending()], [booked(1)], [confirmed], '2026-11-10').get(1)?.price).toBe(451_500n)
  })

  describe('the fills carry their full order identity, as at intake', () => {
    const MOC = { orderType: '매수/MOC', orderedShares: 10 }
    const limit = { orderType: '매수/LOC', orderedShares: 10, orderPrice: 452_000n }

    test('a second market order at another time is not marked against the booked one; the same order read again is', () => {
      const fill = booked(1, { source: 'capture', ...MOC, orderTime: '09:31:05' })
      const marks = vrShownMarks([
        pending({ id: 1, ...MOC, orderTime: '10:15:00' }), pending({ id: 2, captureId: 8, ...MOC, orderTime: '09:31:05' }),
      ], [fill], [], '2026-11-10')
      expect(marks.get(1) ?? null).toBeNull()
      expect(marks.get(2)).toMatchObject({ kind: 'booked', price: 451_500n, shares: 10 })
    })

    test('a stamped typed fill is a known order: a row of another order, marked by a typed fill without identity, is not marked against it', () => {
      const row = pending({ id: 1, shares: 10, price: 450_000n, ...limit, orderPrice: 450_000n, orderTime: '09:35:00' })
      expect(vrShownMarks([row], [booked(1, { shares: 10 })], [], '2026-11-10').get(1)).toMatchObject({ kind: 'booked' })
      expect(vrShownMarks([row], [booked(1, { shares: 10, ...limit, orderTime: '09:31:00' })], [], '2026-11-10').get(1) ?? null).toBeNull()
    })
  })
})

describe('withoutConfirmed: identified confirmed rows find their fill by identity first', () => {
  const ID = { orderType: '매수', orderedShares: 10, orderTime: '09:31:00', orderPrice: 452_000n }
  const row = (id: number, over: Partial<VrPendingRow> = {}): VrPendingRow => ({
    id, runId: 5, captureId: 7, side: 'buy', shares: 4, price: 451_500n, fee: null, filledOn: '2026-11-09', dateRead: true, dupPrice: null, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null,
    orderPrice: null, orderType: null, orderedShares: null, orderTime: null, status: 'confirmed', createdAt: '2026-11-10 00:00:00', ...over,
  })
  const fill = (id: number, over: Partial<VrFillRow> = {}): VrFillRow =>
    ({ id, runId: 5, side: 'buy', shares: 4, price: 451_500n, fee: 0, filledOn: '2026-11-09', source: 'manual', orderPrice: null, orderType: null, orderedShares: null, orderTime: null, createdAt: '2026-11-10 00:00:00', ...over })
  const left = (fills: VrFillRow[], rows: VrPendingRow[]) => withoutConfirmed(fills, rows).map((f) => f.id)

  test('the fill the row booked, edited since (price, shares), is still the row\'s, and a typed fill equal in value is not', () => {
    const edited = fill(1, { ...ID, source: 'capture', price: 450_000n, shares: 5 })
    expect(left([fill(2, { orderPrice: 452_000n }), edited], [row(9, ID)])).toEqual([2])
  })

  test('the trade date is part of the identity: another day\'s fill of the same order time is not the row\'s', () => {
    const otherDay = fill(1, { ...ID, source: 'capture', price: 450_000n, filledOn: '2026-11-06' })
    expect(left([otherDay], [row(9, ID)])).toEqual([1])
    const own = fill(2, { ...ID, source: 'capture', price: 450_000n })
    expect(left([otherDay, own], [row(9, ID)])).toEqual([1])
    expect(left([own, otherDay], [row(9, { ...ID, filledOn: '2026-11-06' })])).toEqual([2])
  })

  test('a fill whose date the owner edited is no longer found by identity', () => {
    const edited = fill(1, { ...ID, source: 'capture', price: 450_000n, filledOn: '2026-11-06' })
    expect(left([edited], [row(9, ID)])).toEqual([1])
  })

  test('a row whose date was not read has no identity: it falls back to value', () => {
    const edited = fill(1, { ...ID, source: 'capture', price: 450_000n })
    expect(left([edited], [row(9, { ...ID, dateRead: false })])).toEqual([1])
    expect(left([fill(2, { ...ID, source: 'capture' })], [row(9, { ...ID, dateRead: false, orderPrice: 452_000n })])).toEqual([])
  })

  test('of several fills of the identity, the one equal in value goes first, then the one with the same shares', () => {
    const older = fill(1, { ...ID, source: 'capture', shares: 4 })
    const newer = fill(2, { ...ID, source: 'capture', shares: 10, price: 450_000n })
    expect(left([older, newer], [row(9, { ...ID, shares: 10, price: 450_000n })])).toEqual([1])
    expect(left([older, newer], [row(9, { ...ID, shares: 10, price: 449_000n })])).toEqual([1])
  })

  test('an identified row whose fill is gone, or an unidentified row, falls back to value; another side is never the row\'s', () => {
    expect(left([fill(1, { orderPrice: 452_000n })], [row(9, ID)])).toEqual([])
    expect(left([fill(1)], [row(9)])).toEqual([])
    expect(left([fill(1, { ...ID, side: 'sell' })], [row(9, { ...ID, shares: 5 })])).toEqual([1])
  })
})
