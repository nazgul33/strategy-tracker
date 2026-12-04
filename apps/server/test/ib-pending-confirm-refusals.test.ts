import { describe, test, expect } from 'bun:test'
import { addIbFill } from '../src/domain/ib/booking'
import { ensureCycle } from '../src/domain/ib/cycles'
import { confirmIbPending, rejectIbPending } from '../src/domain/ib/pending'
import { listIbPendingDays } from '../src/domain/ib/pending-list'
import { A_DAY, A_NEXT, A_START } from './ib-assumed-fixture'
import { codeOf, confirmSetup, seenOf, threeDays, WED } from './ib-pending-confirm-fixture'

/** Every refusal stores nothing: fills, waiting rows, marks, screenshots and cycles are as they were, and the row keeps waiting. */
async function refused(t: Awaited<ReturnType<typeof threeDays>>, id: number, code: string) {
  const before = await t.snapshot()
  expect(await codeOf(confirmIbPending(t.run, id, t.deps, await seenOf(t, id)))).toBe(code)
  expect(await t.snapshot()).toEqual(before)
  expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('pending')
  expect(t.f.captureImages).toHaveLength(1)
}

describe('a refused confirm stores nothing', () => {
  test('ib-settle-first: a buy that only the earlier assumed buy\'s cash carries', async () => {
    const t = await threeDays()
    // $6,665 for 215 shares: the booked cash of $6,850 pays it, the $6,477.50 left after the assumed buy of 12-07 does not.
    const id = await t.pending({ shares: 215, price: 310_000n, filledOn: A_NEXT })
    await refused(t, id, 'ib-settle-first')
    // Once the earlier day is settled the same row books.
    await t.f.repos.ibSettledDayRepo.mark(t.runId, A_DAY, 'manual')
    expect(typeof (await confirmIbPending(t.run, id, t.deps, await seenOf(t, id)))).toBe('number')
  })

  test('fill-date-in-future: a row dated after today', async () => {
    const t = await threeDays()
    const id = await t.pending({ filledOn: '2026-12-10' })
    await refused(t, id, 'fill-date-in-future')
  })

  test('the books\' own codes: more shares than are held, a price of 0', async () => {
    const t = await threeDays()
    await refused(t, await t.pending({ side: 'sell', shares: 400, price: 320_000n, filledOn: A_NEXT }), 'ib-negative-shares')
    const zero = await t.pending({ price: 0n }, false)
    const before = await t.snapshot()
    expect(await codeOf(confirmIbPending(t.run, zero, t.deps, await seenOf(t, zero)))).toBe('invalid-price')
    expect(await t.snapshot()).toEqual(before)
  })

  test('a row dated before the run started is ib-before-start', async () => {
    const t = await threeDays()
    await refused(t, await t.pending({ filledOn: '2026-11-30' }), 'ib-before-start')
  })

  test('a row dated in a closed cycle is refused with ib-cycle-closed', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    await t.fill('sell', 10, 320_000n, '2026-12-02')
    // Cycle 2 holds a fill, so cycle 1 cannot take one dated 12-02 any more.
    await addIbFill(t.run, { side: 'buy', shares: 5, price: '31', fee: '0', filledOn: '2026-12-04' }, t.deps)
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    await refused(t, await t.pending({ filledOn: '2026-12-02', shares: 1, price: 310_000n }), 'ib-cycle-closed')
  })
})

describe('a row decided before the lock was taken', () => {
  /** Cycle 1 sold out on 12-02 and cycle 2 frozen and empty: a fill dated 12-02 is dated in an ended cycle. */
  async function reopenable() {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    await t.fill('sell', 10, 320_000n, '2026-12-02')
    await ensureCycle(t.run, t.f.repos, WED)
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    return t
  }

  test('a row rejected meanwhile answers ib-not-pending with every cycle row still there', async () => {
    const t = await reopenable()
    const id = await t.pending({ filledOn: '2026-12-02', side: 'buy', shares: 1, price: 310_000n })
    const before = await t.snapshot()
    // The reject takes the lock first; the confirm, waiting for it, finds the row decided.
    const seen = await seenOf(t, id)
    const [, res] = await Promise.allSettled([rejectIbPending(t.run, id, t.deps), confirmIbPending(t.run, id, t.deps, seen)])
    expect(res.status).toBe('rejected')
    expect(await codeOf(Promise.reject((res as PromiseRejectedResult).reason))).toBe('ib-not-pending')
    expect(t.f.ib.cycles).toEqual(before.cycles)
    expect(t.f.ib.fills).toEqual(before.fills)
  })

  test('the repo answering that the row is not waiting is ib-not-pending, before anything else was written', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 5, price: 310_000n })
    const before = await t.snapshot()
    t.f.repos.ibPendingRepo.confirm = async () => null
    expect(await codeOf(confirmIbPending(t.run, id, t.deps, await seenOf(t, id)))).toBe('ib-not-pending')
    expect(await t.snapshot()).toEqual(before)
  })

  test('a row dated in cycle 1 while cycle 2 is empty is refused with ib-cycle-closed, stays waiting, and the list shows it cycleClosed', async () => {
    const t = await reopenable()
    const id = await t.pending({ filledOn: '2026-12-02', side: 'buy', shares: 1, price: 310_000n })
    expect((await listIbPendingDays(t.run, t.deps)).map((r) => [r.id, r.cycleClosed])).toEqual([[id, true]])
    await refused(t, id, 'ib-cycle-closed')
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect((await listIbPendingDays(t.run, t.deps)).map((r) => [r.id, r.cycleClosed])).toEqual([[id, true]])
  })
})
