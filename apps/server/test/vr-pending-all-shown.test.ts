import { describe, test, expect } from 'bun:test'
import { confirmAllVrPending, confirmVrPending, previewVrConfirmAll } from '../src/domain/vr/pending'
import type { NewVrShown } from '../src/domain/vr/repo-types'
import { seedCycle, seedFill } from './vr-http-fixture'
import { setup } from './vr-pending-fixture'

type T = Awaited<ReturnType<typeof setup>>

const press = async (t: T) => {
  const p = await previewVrConfirmAll(t.run, t.deps)
  return confirmAllVrPending(t.run, t.deps, { rowIds: p.book.map((r) => r.id), replaceFillIds: p.replace.map((f) => f.id) })
}
const ZEROS = { skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0 }
const DAY = '2026-11-09'
const showed = (t: T, captureId: number, over: Partial<NewVrShown>) =>
  t.s.f.repos.vrCaptureShownRepo.insertMany([{ captureId, runId: t.id, filledOn: DAY, side: 'buy', ...over }])
const identity = (n: number) => ({ orderType: '매수', orderedShares: 10, orderTime: `09:3${n}:00` })

describe('confirmAllVrPending: what the screenshot showed', () => {
  test("a full day's screenshot after three booked fills books only the new one and replaces nothing it showed", async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const booked = [
      await seedFill(t.s, t.id, 'buy', 3, 451_500n, 0, DAY),
      await seedFill(t.s, t.id, 'buy', 4, 443_900n, 0, DAY),
      await seedFill(t.s, t.id, 'buy', 5, 436_600n, 0, DAY),
    ]
    for (const fillId of booked) await showed(t, 8, { fillId })
    await t.seed({ captureId: 8, shares: 6, price: 430_000n })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => [f.shares, f.source])).toEqual([[3, 'manual'], [4, 'manual'], [5, 'manual'], [6, 'capture']])
    expect(t.s.f.vr.fills.slice(0, 3).map((f) => f.id)).toEqual(booked)
  })

  test('a row updating a booked fill replaces it, and the other fills it showed stay', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const partial = await seedFill(t.s, t.id, 'buy', 4, 451_500n, 0, DAY)
    const same = await seedFill(t.s, t.id, 'buy', 5, 443_900n, 0, DAY)
    await showed(t, 8, { fillId: partial, updates: true })
    await showed(t, 8, { fillId: same })
    await t.seed({ captureId: 8, shares: 10, price: 451_500n, dupPrice: 451_500n })
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.replace.map((f) => f.id)).toEqual([partial])
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => [f.shares, f.source])).toEqual([[5, 'manual'], [10, 'capture']])
  })

  test('an older waiting row the newest screenshot showed is booked, one it updated or did not show is superseded', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const shownRow = await t.seed({ captureId: 7, shares: 3, price: 451_500n })
    const updated = await t.seed({ captureId: 7, shares: 2, price: 443_900n }, false)
    const unseen = await t.seed({ captureId: 7, shares: 1, price: 436_600n }, false)
    const fresh = await t.seed({ captureId: 8, shares: 6, price: 430_000n })
    const updating = await t.seed({ captureId: 8, shares: 4, price: 443_900n, dupPrice: 443_900n }, false)
    await showed(t, 8, { pendingId: shownRow })
    await showed(t, 8, { pendingId: updated, updates: true })
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.book.map((r) => r.id).sort()).toEqual([shownRow, fresh, updating].sort())
    expect(await press(t)).toEqual({ confirmed: 3, replaced: 0, ...ZEROS, skippedSuperseded: 2 })
    expect([await t.status(shownRow), await t.status(updated), await t.status(unseen), await t.status(fresh), await t.status(updating)])
      .toEqual(['confirmed', 'pending', 'pending', 'confirmed', 'confirmed'])
    expect(t.s.f.vr.fills.map((f) => f.shares).sort()).toEqual([3, 4, 6])
  })

  test('the newest screenshot is chosen over shown records too: one with no waiting row supersedes the older waiting rows and replaces nothing', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const typed = await seedFill(t.s, t.id, 'buy', 9, 451_500n, 0, DAY)
    const old = await t.seed({ captureId: 7, shares: 3 })
    await showed(t, 9, { fillId: typed })
    expect(await press(t)).toEqual({ confirmed: 0, replaced: 0, ...ZEROS, skippedSuperseded: 1 })
    expect(await t.status(old)).toBe('pending')
    expect(t.s.f.vr.fills.map((f) => f.id)).toEqual([typed])
  })

  test('a screenshot that showed only an older waiting row books it, and replaces the fills it did not show', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const kept = await seedFill(t.s, t.id, 'buy', 2, 436_600n, 0, DAY)
    await seedFill(t.s, t.id, 'buy', 24, 440_000n, 0, DAY)
    const old = await t.seed({ captureId: 7, shares: 3 })
    await showed(t, 9, { pendingId: old })
    await showed(t, 9, { fillId: kept })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => [f.shares, f.source]).sort()).toEqual([[2, 'manual'], [3, 'capture']])
  })

  test('a typed total the screenshot did not show is still replaced', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await seedFill(t.s, t.id, 'buy', 24, 440_000n, 0, DAY)
    const booked = await seedFill(t.s, t.id, 'buy', 4, 451_500n, 0, DAY)
    await showed(t, 8, { fillId: booked })
    await t.seed({ captureId: 8, shares: 6, price: 443_900n })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => [f.shares, f.source])).toEqual([[4, 'manual'], [6, 'capture']])
  })

  test('a fill booked from a waiting row the screenshot showed stays', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const older = await t.seed({ captureId: 7, shares: 3, price: 451_500n })
    await confirmVrPending(t.run, older, t.deps)
    await showed(t, 8, { pendingId: older })
    await t.seed({ captureId: 8, shares: 6, price: 443_900n })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.shares).sort()).toEqual([3, 6])
  })

  test('shown records of another day, side or older capture change nothing', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const fill = await seedFill(t.s, t.id, 'buy', 4, 451_500n, 0, DAY)
    await showed(t, 6, { fillId: fill })
    await showed(t, 9, { fillId: fill, filledOn: '2026-11-08' })
    await showed(t, 9, { fillId: fill, side: 'sell' })
    await t.seed({ captureId: 8, shares: 6 })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([6])
  })
})

describe('confirmAllVrPending: a shown entry counts on the day and side it was shown for', () => {
  const OTHER = '2026-11-08'

  test('a waiting row shown on one day and edited to another is superseded there by that day\'s newer screenshot', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const moved = await t.seed({ captureId: 7, shares: 3, price: 451_500n, filledOn: OTHER })
    await showed(t, 8, { pendingId: moved })
    const own = await t.seed({ captureId: 8, shares: 6, price: 443_900n })
    const newer = await t.seed({ captureId: 9, shares: 5, price: 436_600n, filledOn: OTHER })
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 0, ...ZEROS, skippedSuperseded: 1 })
    expect([await t.status(moved), await t.status(own), await t.status(newer)]).toEqual(['pending', 'confirmed', 'confirmed'])
  })

  test('a booked fill shown on one day and edited to another is not protected there', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const moved = await seedFill(t.s, t.id, 'buy', 4, 451_500n, 0, OTHER)
    await showed(t, 8, { fillId: moved })
    await t.seed({ captureId: 8, shares: 6, price: 443_900n })
    await t.seed({ captureId: 9, shares: 5, price: 436_600n, filledOn: OTHER })
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.shares).sort()).toEqual([5, 6])
  })
})

describe('confirmAllVrPending: shown records and own confirmed rows together', () => {
  test('a confirmed row protects a different equal fill, not the shown one twice', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const shownFill = await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, DAY)
    const confirmedRow = await t.seed({ captureId: 8, shares: 10, price: 451_500n })
    await confirmVrPending(t.run, confirmedRow, t.deps)
    const bookedByRow = t.s.f.vr.fills.find((f) => f.id !== shownFill)!.id
    await showed(t, 8, { fillId: shownFill })
    await t.seed({ captureId: 8, shares: 6, price: 443_900n })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.id)).toEqual(expect.arrayContaining([shownFill, bookedByRow]))
    expect(t.s.f.vr.fills).toHaveLength(3)
  })

  test('with a third equal fill the confirmed row still protects only one of the unshown ones', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const shownFill = await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, DAY)
    const extra = await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, DAY)
    const confirmedRow = await t.seed({ captureId: 8, shares: 10, price: 451_500n })
    await confirmVrPending(t.run, confirmedRow, t.deps)
    await showed(t, 8, { fillId: shownFill })
    await t.seed({ captureId: 8, shares: 6, price: 443_900n })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.id)).toContain(shownFill)
    expect(t.s.f.vr.fills).toHaveLength(3)
    expect(t.s.f.vr.fills.filter((f) => f.id === extra || f.source === 'capture')).toHaveLength(2)
  })

  test('shown records before the cycle start or after today are ignored', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const BEFORE = '2026-10-30', AFTER = '2026-11-11'
    const early = await seedFill(t.s, t.id, 'buy', 4, 451_500n, 0, BEFORE)
    const late = await seedFill(t.s, t.id, 'buy', 4, 451_500n, 0, AFTER)
    await showed(t, 20, { fillId: early, filledOn: BEFORE })
    await showed(t, 20, { fillId: late, filledOn: AFTER })
    const old = await t.seed({ captureId: 7, shares: 3, price: 443_900n })
    const early1 = await t.seed({ captureId: 8, shares: 2, price: 443_900n, filledOn: BEFORE })
    const late1 = await t.seed({ captureId: 8, shares: 2, price: 443_900n, filledOn: AFTER })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS, skippedOutsideCycle: 1, skippedFuture: 1 })
    expect([await t.status(old), await t.status(early1), await t.status(late1)]).toEqual(['confirmed', 'pending', 'pending'])
    expect(t.s.f.vr.fills.map((f) => f.id)).toEqual(expect.arrayContaining([early, late]))
  })
})

describe('confirmAllVrPending: the identity of a booked row', () => {
  test('a fill booked by Confirm all keeps the row\'s order type, ordered shares, order time and order price', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.seed({ shares: 4, orderPrice: 452_000n, ...identity(1) })
    await t.seed({ shares: 5, price: 443_900n })
    await press(t)
    expect(t.s.f.vr.fills.map((f) => [f.shares, f.orderPrice, f.orderType, f.orderedShares, f.orderTime])).toEqual([
      [4, 452_000n, '매수', 10, '09:31:00'], [5, null, null, null, null],
    ])
  })
})
