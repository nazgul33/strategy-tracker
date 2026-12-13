import { describe, test, expect } from 'bun:test'
import { confirmAllVrPending, previewVrConfirmAll } from '../src/domain/vr/pending'
import { VR_SHOWN_FROM } from '../src/domain/vr/repo-types'
import { seedCycle, seedFill } from './vr-http-fixture'
import { setup } from './vr-pending-fixture'

type T = Awaited<ReturnType<typeof setup>>

const press = async (t: T) => {
  const p = await previewVrConfirmAll(t.run, t.deps)
  return confirmAllVrPending(t.run, t.deps, { rowIds: p.book.map((r) => r.id), replaceFillIds: p.replace.map((f) => f.id) })
}
const ZEROS = { skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0, skippedMarked: 0 }
const DAY = '2026-11-09'
const OTHER = '2026-11-06'

// A screenshot read before the deploy has no shown records: its day and side books its rows and replaces nothing.
describe('confirmAllVrPending: screenshots read before shown records were kept (vrShownFrom)', () => {
  test('a (day, side) whose newest screenshot is at or below the watermark books its rows and replaces nothing', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.s.f.repos.settingsRepo.set(VR_SHOWN_FROM, '8')
    const typed = await seedFill(t.s, t.id, 'buy', 3, 443_900n, 0, DAY)
    const old = await t.seed({ captureId: 7, shares: 2 })
    const row = await t.seed({ captureId: 8, shares: 6, price: 430_000n })
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect([p.book.map((r) => r.id), p.replace]).toEqual([[row], []])
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS, skippedSuperseded: 1 })
    expect(t.s.f.vr.fills.map((f) => f.id)).toContain(typed)
    expect(await t.status(old)).toBe('pending')
  })

  test('a (day, side) whose newest screenshot is above the watermark replaces as usual, another day below it does not', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.s.f.repos.settingsRepo.set(VR_SHOWN_FROM, '7')
    const before = await seedFill(t.s, t.id, 'buy', 3, 443_900n, 0, OTHER)
    const after = await seedFill(t.s, t.id, 'buy', 3, 443_900n, 0, DAY)
    await t.seed({ captureId: 7, shares: 2, filledOn: OTHER })
    await t.seed({ captureId: 8, shares: 6, price: 430_000n })
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.replace.map((f) => f.id)).toEqual([after])
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.id)).toContain(before)
    expect(t.s.f.vr.fills.map((f) => f.id)).not.toContain(after)
  })

  test('no watermark stored (or one that is not a whole number) leaves every screenshot after it', async () => {
    for (const stored of [null, 'x', '-3']) {
      const t = await setup()
      await seedCycle(t.s, t.id)
      if (stored !== null) await t.s.f.repos.settingsRepo.set(VR_SHOWN_FROM, stored)
      await seedFill(t.s, t.id, 'buy', 3, 443_900n, 0, DAY)
      await t.seed({ captureId: 1, shares: 6, price: 430_000n })
      expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    }
  })
})
