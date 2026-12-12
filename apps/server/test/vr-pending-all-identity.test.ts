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
const ZEROS = { skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0 }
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
