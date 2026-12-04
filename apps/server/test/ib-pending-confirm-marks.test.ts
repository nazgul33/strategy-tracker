import { describe, test, expect } from 'bun:test'
import { confirmIbPending, listIbPending } from '../src/domain/ib/pending'
import { confirmAllIbPending } from '../src/domain/ib/pending-all'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { A_DAY, A_START, DAY_ORDERS, order } from './ib-assumed-fixture'
import { confirmSetup, seenOf, threeDays, type ConfirmSetup } from './ib-pending-confirm-fixture'

const ZEROS = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null }
const view = async (t: ConfirmSetup) => (await listIbPending(t.run, t.deps)).map((r) => ({ id: r.id, label: r.label, dupPrice: r.dupPrice, kind: r.order?.kind ?? null }))
const status = async (t: ConfirmSetup, id: number) => (await t.f.repos.ibPendingRepo.get(t.runId, id))!.status

/** 100 shares held; 12-07's close of $29.00 fills both ladder buys of 3: L1 (LOC @ 30.00) and L2 (LOC @ 29.50). */
async function ladderDay(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, [order('buy', 'loc', 'ladder', 300_000n, 3), order('buy', 'loc', 'ladder', 295_000n, 3)])
  await t.close(A_DAY, 290_000n)
  return t
}

describe('a fill typed while a row waits marks the row as a possible duplicate', () => {
  test('(a) a typed fill with no kind answers no order: the row stays as expected, is shown marked, and confirm all leaves it', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    expect(await view(t)).toEqual([{ id, label: 'as-expected', dupPrice: null, kind: 'main' }])
    await t.fill('buy', 12, 310_200n, A_DAY)
    expect(await view(t)).toEqual([{ id, label: 'as-expected', dupPrice: 310_200n, kind: 'main' }])
    expect(await t.shares()).toBe(112)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, skippedDuplicates: 1 })
    expect(await t.shares()).toBe(112)
    expect(await status(t, id)).toBe('pending')
  })

  test('(b) a typed ladder fill answers the first ladder order: the row for the second is shown marked, and confirm all books nothing', async () => {
    const t = await ladderDay()
    const id = await t.pending({ shares: 3, price: 290_000n, orderPrice: 295_000n })
    await t.fill('buy', 3, 290_000n, A_DAY, 'ladder')
    expect(await view(t)).toEqual([{ id, label: 'as-expected', dupPrice: 290_000n, kind: 'ladder' }])
    expect((await listIbPending(t.run, t.deps))[0]!.order).toMatchObject({ price: 295_000n })
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, skippedDuplicates: 1 })
    expect(await t.f.repos.ibFillRepo.listForRun(t.runId)).toHaveLength(2)
  })

  test('the mark is computed on every list and not stored', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const typed = await t.fill('buy', 12, 310_200n, A_DAY)
    expect((await view(t))[0]!.dupPrice).toBe(310_200n)
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.dupPrice).toBeNull()
    // The booked fill is deleted again: the row is not marked any more.
    await t.f.repos.ibFillRepo.deleteById(t.runId, typed)
    expect((await view(t))[0]!.dupPrice).toBeNull()
  })

  test('a stored mark is kept as it is: the computed one never replaces it', async () => {
    const t = await threeDays()
    await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, dupPrice: 300_000n })
    await t.fill('buy', 12, 310_200n, A_DAY)
    expect((await view(t))[0]!.dupPrice).toBe(300_000n)
  })

  test('a row shown as a possible duplicate can still be confirmed by hand', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    await t.fill('buy', 12, 310_200n, A_DAY)
    expect((await view(t))[0]!.dupPrice).toBe(310_200n)
    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ source: 'capture', orderKind: 'main', shares: 12 })
    expect(await t.shares()).toBe(124)
  })

  test('a row that only resembles a booked fill is not marked: the same shares and price under another order price is normal', async () => {
    const t = await ladderDay()
    const first = await t.pending({ shares: 3, price: 290_000n, orderPrice: 300_000n })
    const second = await t.pending({ shares: 3, price: 290_000n, orderPrice: 295_000n }, false)
    await confirmIbPending(t.run, first, t.deps, await seenOf(t, first))
    expect(await view(t)).toEqual([{ id: second, label: 'as-expected', dupPrice: null, kind: 'ladder' }])
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 1 })
    expect(await status(t, second)).toBe('confirmed')
  })

  test('two equal rows against one equal booked fill: one is the booked fill\'s twin and is marked, the other stays and is booked', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    // The close of $30.00 fills the main and the average buy of 12.
    await t.close(A_DAY, 300_000n)
    const first = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const second = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    // A fill with no kind could not be tied to one order and would mark both rows: it is typed as the average order's.
    await t.fill('buy', 12, 300_000n, A_DAY, 'average')
    expect((await view(t)).map((r) => [r.id, r.dupPrice])).toEqual([[first, null], [second, 300_000n]])
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 1, skippedDuplicates: 1 })
    expect([await status(t, first), await status(t, second)]).toEqual(['confirmed', 'pending'])
  })
})

describe('a day settled by "Filled as assumed" where only the main order was assumed filled', () => {
  test('the row of the unfilled average order stays differs; a row with no order price is already booked on main, and marked too when its price is the booked one', async () => {
    const t = await threeDays()
    // 12-07: the close of $31.02 fills the main buy of 12 only; the average order of 12 @ 30.55 is not filled.
    const average = await t.pending({ shares: 12, price: 305_000n, orderPrice: 305_500n })
    const bare = await t.pending({ shares: 12, price: 310_200n }, false)
    expect((await view(t)).map((r) => [r.label, r.kind])).toEqual([['differs', 'average'], ['as-expected', 'main']])
    await settleAsAssumed(t.run, A_DAY, t.deps)
    // The booked fill is the assumed main buy (12 @ 31.02, order price 31.40). The bare row has its side, shares and price, so the match drops it
    // against that fill: shown with its own price as the mark. The average row has another price and a known order price on both sides: not marked.
    expect(await view(t)).toEqual([
      { id: average, label: 'differs', dupPrice: null, kind: 'average' },
      { id: bare, label: 'already-booked', dupPrice: 310_200n, kind: 'main' },
    ])
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, skippedDuplicates: 1, skippedLabel: 1 })
  })
})
