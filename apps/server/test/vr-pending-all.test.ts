import { describe, test, expect } from 'bun:test'
import { feeCents } from '@st/core/money'
import { confirmAllVrPending, confirmVrPending, previewVrConfirmAll } from '../src/domain/vr/pending'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { seedCycle, seedFill } from './vr-http-fixture'
import { code, setup } from './vr-pending-fixture'
import { NO_RECORD } from './decision-fakes'

type T = Awaited<ReturnType<typeof setup>>

const seenOf = async (t: T) => {
  const p = await previewVrConfirmAll(t.run, t.deps)
  return { rowIds: p.book.map((r) => r.id), replaceFillIds: p.replace.map((f) => f.id) }
}
const press = async (t: T) => confirmAllVrPending(t.run, t.deps, await seenOf(t))
const shares = (t: T) => t.s.f.vr.fills.reduce((n, f) => n + (f.side === 'buy' ? f.shares : -f.shares), 0)
const ZEROS = { skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0, skippedMarked: 0 }

describe('confirmAllVrPending: replace by day and side', () => {
  test("a typed total of 24 is replaced by the screenshot's 12 and 12 on that day and side", async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await seedFill(t.s, t.id, 'buy', 24, 451_500n, 0, '2026-11-09')
    await t.seed({ shares: 12 })
    await t.seed({ shares: 12, price: 443_900n }, false)
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => [f.side, f.shares, f.source, f.filledOn])).toEqual([['buy', 12, 'capture', '2026-11-09'], ['buy', 12, 'capture', '2026-11-09']])
    expect(shares(t)).toBe(24)
    expect((await t.s.f.repos.vrPendingRepo.listForRun(t.id, 'pending'))).toHaveLength(0)
    expect(t.s.f.captureImages).toHaveLength(0)
  })

  test('a fill typed after the row arrived is replaced, not doubled', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.seed({ shares: 10 })
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-09')
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills).toHaveLength(1)
    expect(t.s.f.vr.fills[0]).toMatchObject({ source: 'capture', shares: 10, fee: feeCents(451_500n, 10, 700) })
  })

  test('days and sides the rows do not show are untouched', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const other = [
      await seedFill(t.s, t.id, 'buy', 50, 451_500n, 0, '2026-11-04'),
      await seedFill(t.s, t.id, 'buy', 3, 451_500n, 0, '2026-11-08'),
      await seedFill(t.s, t.id, 'sell', 4, 451_500n, 0, '2026-11-09'),
    ]
    await seedFill(t.s, t.id, 'buy', 9, 451_500n, 0, '2026-11-09')
    await t.seed({ shares: 10 })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.filter((f) => other.includes(f.id)).map((f) => f.shares)).toEqual([50, 3, 4])
    expect(t.s.f.vr.fills.map((f) => [f.filledOn, f.side, f.shares, f.source])).toEqual([
      ['2026-11-04', 'buy', 50, 'manual'], ['2026-11-08', 'buy', 3, 'manual'], ['2026-11-09', 'sell', 4, 'manual'], ['2026-11-09', 'buy', 10, 'capture'],
    ])
  })

  test('two screenshots of one day and side: only the newest is booked', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const old1 = await t.seed({ captureId: 7, shares: 3 })
    const old2 = await t.seed({ captureId: 7, shares: 4, price: 443_900n }, false)
    const newest = await t.seed({ captureId: 8, shares: 6 })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS, skippedSuperseded: 2 })
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([6])
    expect([await t.status(old1), await t.status(old2), await t.status(newest)]).toEqual(['pending', 'pending', 'confirmed'])
    expect(t.s.f.captureImages.map((i) => i.captureId)).toEqual([7])
  })

  test('a same-day buy and sell both book, the buy first, even when the sell is listed first', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.seed({ side: 'sell', shares: 5 })
    await t.seed({ side: 'buy', shares: 5 }, false)
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 0, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.side)).toEqual(['buy', 'sell'])
  })

  test("a row of the screenshot confirmed by hand stays booked: Confirm all books the other two and replaces nothing", async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const a = await t.seed({ shares: 4, price: 451_500n })
    await t.seed({ shares: 5, price: 443_900n }, false)
    await t.seed({ shares: 6, price: 436_600n }, false)
    await confirmVrPending(t.run, a, t.deps)
    const handBooked = t.s.f.vr.fills.map((f) => f.id)
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 0, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.shares).sort()).toEqual([4, 5, 6])
    expect(t.s.f.vr.fills.find((f) => f.shares === 4)!.id).toBe(handBooked[0]!)
    expect(shares(t)).toBe(15)
  })

  test('a typed total beside one hand-confirmed row of the screenshot is replaced; the hand-confirmed fill stays', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const a = await t.seed({ shares: 4, price: 451_500n })
    await t.seed({ shares: 5, price: 443_900n }, false)
    await confirmVrPending(t.run, a, t.deps)
    await seedFill(t.s, t.id, 'buy', 20, 440_000n, 0, '2026-11-09')
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => [f.shares, f.source]).sort()).toEqual([[4, 'capture'], [5, 'capture']])
  })

  test('only the newest capture\'s confirmed rows are kept: a confirmed row of an older screenshot does not protect its fill', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const old = await t.seed({ captureId: 7, shares: 4, price: 451_500n })
    await confirmVrPending(t.run, old, t.deps)
    await t.seed({ captureId: 8, shares: 5, price: 443_900n }, false)
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([5])
  })

  test("a newer screenshot whose rows were all confirmed by hand supersedes an older one's waiting rows: nothing is replaced", async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const old1 = await t.seed({ captureId: 7, shares: 3, price: 451_500n })
    const old2 = await t.seed({ captureId: 7, shares: 4, price: 443_900n }, false)
    const newer = await t.seed({ captureId: 8, shares: 6, price: 436_600n })
    await confirmVrPending(t.run, newer, t.deps)
    const before = t.s.f.vr.fills.map((f) => ({ ...f }))
    expect(await press(t)).toEqual({ confirmed: 0, replaced: 0, ...ZEROS, skippedSuperseded: 2 })
    expect(t.s.f.vr.fills).toEqual(before)
    expect([await t.status(old1), await t.status(old2)]).toEqual(['pending', 'pending'])
  })

  test('a rejected row of a newer screenshot does not make that screenshot the newest', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.seed({ captureId: 7, shares: 3 })
    const rejected = await t.seed({ captureId: 8, shares: 6, price: 436_600n }, false)
    await t.s.f.repos.vrPendingRepo.reject(t.id, rejected, NO_RECORD)
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 0, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([3])
  })

  test('twins inside one screenshot are both booked', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.seed({ shares: 5 })
    await t.seed({ shares: 5 }, false)
    expect(await press(t)).toEqual({ confirmed: 2, replaced: 0, ...ZEROS })
    expect(shares(t)).toBe(10)
  })

  test('rows dated before the cycle start stay waiting and no fill before the start is deleted', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id, { startDate: '2026-11-05', scheduledStart: '2026-11-05' })
    const early = await seedFill(t.s, t.id, 'buy', 8, 451_500n, 0, '2026-11-03')
    const rowEarly = await t.seed({ filledOn: '2026-11-03', shares: 2 })
    await seedFill(t.s, t.id, 'buy', 9, 451_500n, 0, '2026-11-09')
    await t.seed({ shares: 10, captureId: 8 }, false)
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS, skippedOutsideCycle: 1 })
    expect(t.s.f.vr.fills.map((f) => f.id)).toContain(early)
    expect(await t.status(rowEarly)).toBe('pending')
    expect(t.s.f.vr.fills.map((f) => [f.filledOn, f.shares])).toEqual([['2026-11-03', 8], ['2026-11-09', 10]])
  })

  test('with no cycle yet the whole run is in scope', async () => {
    const t = await setup()
    await seedFill(t.s, t.id, 'buy', 8, 451_500n, 0, '2026-10-20')
    await t.seed({ filledOn: '2026-10-20', shares: 9 })
    expect(await press(t)).toEqual({ confirmed: 1, replaced: 1, ...ZEROS })
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([9])
  })

  test('undated rows stay waiting and their day is not replaced', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await seedFill(t.s, t.id, 'buy', 9, 451_500n, 0, '2026-11-09')
    const undated = await t.seed({ dateRead: false })
    expect(await press(t)).toEqual({ confirmed: 0, replaced: 0, ...ZEROS, skippedUndated: 1 })
    expect(await t.status(undated)).toBe('pending')
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([9])
  })

  test('a row dated after today stays waiting and is counted skippedFuture', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const future = await t.seed({ filledOn: '2026-11-11' })
    expect(await press(t)).toEqual({ confirmed: 0, replaced: 0, ...ZEROS, skippedFuture: 1, skippedMarked: 0 })
    expect(await t.status(future)).toBe('pending')
  })

  test('nothing waiting gives zeros', async () => {
    const t = await setup()
    expect(await press(t)).toEqual({ confirmed: 0, replaced: 0, ...ZEROS })
  })

  test('a replace leaving negative shares writes nothing', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-05')
    await seedFill(t.s, t.id, 'sell', 8, 451_500n, 0, '2026-11-09')
    const row = await t.seed({ filledOn: '2026-11-05', shares: 5 })
    const before = t.s.f.vr.fills.map((f) => ({ ...f }))
    expect(await code(confirmAllVrPending(t.run, t.deps, await seenOf(t)))).toBe('vr-negative-shares')
    expect(t.s.f.vr.fills).toEqual(before)
    expect(await t.status(row)).toBe('pending')
  })

  test('a row that fails the fill format refuses the whole press', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.seed({ price: 0n })
    const ok = await t.seed({ captureId: 7, shares: 2, price: 443_900n }, false)
    expect(await code(confirmAllVrPending(t.run, t.deps, await seenOf(t)))).toBe('invalid-price')
    expect(t.s.f.vr.fills).toHaveLength(0)
    expect(await t.status(ok)).toBe('pending')
  })
})

describe('confirmAllVrPending: refusals', () => {
  const heldRun = async () => {
    const t = await setup()
    const deps = { ...t.deps, today: '2026-12-10' }
    t.s.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    t.s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 4, denominator: 1 }])
    return { t, deps }
  }
  const seenWith = async (t: T, deps: typeof t.deps) => {
    const p = await previewVrConfirmAll(t.run, deps)
    return { rowIds: p.book.map((r) => r.id), replaceFillIds: p.replace.map((f) => f.id) }
  }

  test('a split-held run refuses the whole press', async () => {
    const { t, deps } = await heldRun()
    await seedFill(t.s, t.id, 'buy', 9, 451_500n, 0, '2026-12-08')
    const okRow = await t.seed({ filledOn: '2026-12-01', shares: 2 })
    const heldRow = await t.seed({ filledOn: '2026-12-08', shares: 3, captureId: 8 }, false)
    expect(await code(confirmAllVrPending(t.run, deps, await seenWith(t, deps)))).toBe('split-held')
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([9])
    expect([await t.status(okRow), await t.status(heldRow)]).toEqual(['pending', 'pending'])
  })

  test('an answered split refuses a row dated before its day', async () => {
    const { t, deps } = await heldRun()
    await seedFill(t.s, t.id, 'buy', 100, 400_000n, 0, '2026-11-02')
    await t.s.f.runSplits.runSplitRepo.insert({
      runId: t.id, ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 4, denominator: 1, kind: 'confirmed', sharesAfter: 400, cashInLieuCents: 0, sharesBefore: 100, stateBefore: null,
    })
    const row = await t.seed({ filledOn: '2026-12-04', shares: 3 })
    expect(await code(confirmAllVrPending(t.run, deps, await seenWith(t, deps)))).toBe('split-answered')
    expect(t.s.f.vr.fills).toHaveLength(1)
    expect(await t.status(row)).toBe('pending')
  })

  test('a seen that differs from the plan is vr-pending-changed and writes nothing', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const row = await t.seed({ shares: 10 })
    const seen = await seenOf(t)
    await seedFill(t.s, t.id, 'buy', 9, 451_500n, 0, '2026-11-09')
    expect(await code(confirmAllVrPending(t.run, t.deps, seen))).toBe('vr-pending-changed')
    await t.seed({ shares: 1, captureId: 8 }, false)
    expect(await code(confirmAllVrPending(t.run, t.deps, await seenOf(t).then((s) => ({ ...s, rowIds: [row] }))))).toBe('vr-pending-changed')
    expect(await code(confirmAllVrPending(t.run, t.deps, null))).toBe('vr-pending-changed')
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([9])
    expect(await t.status(row)).toBe('pending')
  })

  test('a row decided after the plan was read is vr-pending-changed and the fills stay', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await seedFill(t.s, t.id, 'buy', 9, 451_500n, 0, '2026-11-09')
    const a = await t.seed({ shares: 4 })
    await t.seed({ shares: 6 }, false)
    const seen = await seenOf(t)
    const real = t.s.f.repos.vrPendingRepo.listForRun
    // The row is rejected between the plan's read and the write: the transaction finds it taken.
    t.s.f.repos.vrPendingRepo.listForRun = async (...args) => {
      const rows = await real(...args)
      await t.s.f.repos.vrPendingRepo.reject(t.id, a, NO_RECORD)
      t.s.f.repos.vrPendingRepo.listForRun = real
      return rows
    }
    expect(await code(confirmAllVrPending(t.run, t.deps, seen))).toBe('vr-pending-changed')
    expect(t.s.f.vr.fills.map((f) => f.shares)).toEqual([9])
  })

  test('a closed run is run-closed, even for a run row read before it closed', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    await t.seed()
    const seen = await seenOf(t)
    await t.s.f.repos.vrRunRepo.updateStatus(t.id, 'closed')
    expect(await code(confirmAllVrPending(t.run, t.deps, seen))).toBe('run-closed')
    expect(t.s.f.vr.fills).toHaveLength(0)
  })
})

describe('previewVrConfirmAll', () => {
  test('the preview lists the rows to book and the fills to replace', async () => {
    const t = await setup()
    await seedCycle(t.s, t.id)
    const typed = await seedFill(t.s, t.id, 'buy', 24, 451_500n, 0, '2026-11-09')
    await seedFill(t.s, t.id, 'buy', 3, 451_500n, 0, '2026-11-08')
    const a = await t.seed({ shares: 12 })
    const b = await t.seed({ shares: 12, price: 443_900n }, false)
    const older = await t.seed({ shares: 1, captureId: 3 }, false)
    await t.seed({ dateRead: false, captureId: 9 }, false)
    const p = await previewVrConfirmAll(t.run, t.deps)
    expect(p.book.map((r) => r.id)).toEqual([a, b])
    expect(p.book[0]).toMatchObject({ id: a, shares: 12, hasImage: true, dateAfterToday: false })
    expect(p.replace.map((f) => f.id)).toEqual([typed])
    expect(p.replace[0]).toMatchObject({ shares: 24, beforeCycle: false, source: 'manual' })
    expect({ u: p.skippedUndated, o: p.skippedOutsideCycle, s: p.skippedSuperseded, f: p.skippedFuture }).toEqual({ u: 1, o: 0, s: 1, f: 0 })
    expect(await t.status(older)).toBe('pending')
    expect(t.s.f.vr.fills).toHaveLength(2)
  })
})
