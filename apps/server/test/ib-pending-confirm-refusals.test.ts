import { describe, test, expect } from 'bun:test'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { bookRow } from './ib-confirm-checked-fixture'
import { codeOf, threeDays } from './ib-pending-confirm-fixture'

/** Every refusal stores nothing: fills, waiting rows, marks, screenshots and cycles are as they were, and the row keeps waiting. */
async function refused(t: Awaited<ReturnType<typeof threeDays>>, id: number, code: string) {
  const before = await t.snapshot()
  expect(await codeOf(bookRow(t, id))).toBe(code)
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
    expect(typeof (await bookRow(t, id))).toBe('number')
  })

  test('the books\' own codes: more shares than are held, a price of 0', async () => {
    const t = await threeDays()
    await refused(t, await t.pending({ side: 'sell', shares: 400, price: 320_000n, filledOn: A_NEXT }), 'ib-negative-shares')
    const zero = await t.pending({ price: 0n }, false)
    const before = await t.snapshot()
    expect(await codeOf(bookRow(t, zero))).toBe('invalid-price')
    expect(await t.snapshot()).toEqual(before)
  })

  test('a row dated before the run started is ib-before-start', async () => {
    const t = await threeDays()
    await refused(t, await t.pending({ filledOn: '2026-11-30' }), 'ib-before-start')
  })
})
