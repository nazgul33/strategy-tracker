import { describe, test, expect } from 'bun:test'
import { editVrFill } from '../src/domain/vr/booking'
import { confirmAllVrPending, confirmVrPending, previewVrConfirmAll } from '../src/domain/vr/pending'
import { seedCycle, seedFill } from './vr-http-fixture'
import { setup } from './vr-pending-fixture'

type T = Awaited<ReturnType<typeof setup>>

const press = async (t: T) => {
  const p = await previewVrConfirmAll(t.run, t.deps)
  return confirmAllVrPending(t.run, t.deps, { rowIds: p.book.map((r) => r.id), replaceFillIds: p.replace.map((f) => f.id) })
}
const ZEROS = { skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0, skippedMarked: 0 }
const DAY = '2026-11-09'
const A = { captureId: 8, shares: 4, price: 451_500n, orderPrice: 452_000n, orderType: '매수', orderedShares: 10, orderTime: '09:31:00' }

describe('confirmAllVrPending: a confirmed row keeps the fill it booked by identity', () => {
  test('confirm A, edit its fill\'s price, Confirm all the rest: the edited fill stays', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const a = await t.seed(A)
    await confirmVrPending(t.run, a, t.deps)
    const fa = t.s.f.vr.fills[0]!.id
    await editVrFill(t.run, fa, { side: 'buy', shares: 4, price: '45.10', filledOn: DAY }, t.deps)
    await t.seed({ captureId: 8, shares: 6, price: 443_900n }, false)
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.replace).toEqual([])
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS })
    expect(t.s.f.vr.fills.find((f) => f.id === fa)).toMatchObject({ price: 451_000n, orderTime: '09:31:00' })
  })

  test('a typed fill equal in value to the confirmed row is replaced, the row\'s own edited fill stays', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const a = await t.seed(A)
    await confirmVrPending(t.run, a, t.deps)
    const fa = t.s.f.vr.fills[0]!.id
    await editVrFill(t.run, fa, { side: 'buy', shares: 4, price: '45.10', filledOn: DAY }, t.deps)
    const typed = await seedFill(t.s, t.id, 'buy', 4, 451_500n, 0, DAY)
    await t.seed({ captureId: 8, shares: 6, price: 443_900n }, false)
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.replace.map((f) => f.id)).toEqual([typed])
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.id)).toContain(fa)
  })
})

describe('confirmAllVrPending: a market order has an identity too', () => {
  test('confirm a market row (no order price), edit its fill\'s price, Confirm all the rest: the edited fill stays', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const a = await t.seed({ ...A, orderPrice: null, orderType: '매수/시장가' })
    await confirmVrPending(t.run, a, t.deps)
    const fa = t.s.f.vr.fills[0]!.id
    await editVrFill(t.run, fa, { side: 'buy', shares: 4, price: '45.10', filledOn: DAY }, t.deps)
    await t.seed({ captureId: 8, shares: 6, price: 443_900n }, false)
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.replace).toEqual([])
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS })
    expect(t.s.f.vr.fills.find((f) => f.id === fa)).toMatchObject({ price: 451_000n, orderTime: '09:31:00', orderPrice: null })
  })
})

describe('confirmAllVrPending: the identity is per trade day', () => {
  const D1 = '2026-11-05'
  const D2 = '2026-11-09'
  const B = { shares: 6, price: 443_900n }

  test('each confirmed row keeps its own day\'s fill, whatever the other day shows', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const a1 = await t.seed({ ...A, filledOn: D1 })
    const a2 = await t.seed({ ...A, filledOn: D2 }, false)
    await t.seed({ captureId: 8, ...B, filledOn: D1 }, false)
    await t.seed({ captureId: 8, ...B, filledOn: D2 }, false)
    await confirmVrPending(t.run, a1, t.deps)
    await confirmVrPending(t.run, a2, t.deps)
    const [f1, f2] = t.s.f.vr.fills.map((f) => f.id)
    await editVrFill(t.run, f1!, { side: 'buy', shares: 4, price: '45.10', filledOn: D1 }, t.deps)
    await editVrFill(t.run, f2!, { side: 'buy', shares: 4, price: '45.10', filledOn: D2 }, t.deps)
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.replace).toEqual([])
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 0, ...ZEROS })
  })

  test('the same order time on another day does not protect the fill of an older screenshot\'s row', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const old = await t.seed({ ...A, captureId: 6, filledOn: D2 })
    await confirmVrPending(t.run, old, t.deps)
    const oldFill = t.s.f.vr.fills[0]!.id
    const a1 = await t.seed({ ...A, filledOn: D1 }, false)
    await t.seed({ captureId: 8, ...B, filledOn: D1 }, false)
    await t.seed({ captureId: 8, ...B, filledOn: D2 }, false)
    await confirmVrPending(t.run, a1, t.deps)
    await t.s.f.repos.vrFillRepo.deleteById(t.id, t.s.f.vr.fills.find((f) => f.filledOn === D1)!.id)
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.replace.map((f) => f.id)).toEqual([oldFill])
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.id)).not.toContain(oldFill)
  })
})
