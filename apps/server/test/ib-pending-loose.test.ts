import { describe, test, expect } from 'bun:test'
import { listIbPending } from '../src/domain/ib/pending'
import { settleAsAssumed, settleByHand } from '../src/domain/ib/settle'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS } from './ib-assumed-fixture'
import { confirmSetup, type ConfirmSetup } from './ib-pending-confirm-fixture'


/** 100 shares booked; 12-07's orders are main 12 and average 12, and its close of $30.00 fills both. */
async function bothBuys(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, DAY_ORDERS)
  await t.close(A_DAY, 300_000n)
  return t
}
const twoRows = async (t: ConfirmSetup) => {
  const main = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
  const average = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
  return { main, average }
}
const view = async (t: ConfirmSetup) => (await listIbPending(t.run, t.deps)).map((r) => [r.id, r.label, r.dupPrice] as const)

describe('a booked fill the app cannot tie to one sent order marks the rows of its day and side', () => {
  test('a day booked as one total with no kind: both rows are possible duplicates', async () => {
    const t = await bothBuys()
    const { main, average } = await twoRows(t)
    expect(await t.shares()).toBe(124)
    await t.fill('buy', 24, 299_000n, A_DAY)
    expect(await t.shares()).toBe(124)
    expect(await view(t)).toEqual([[main, 'as-expected', 299_000n], [average, 'as-expected', 299_000n]])
    expect(await t.shares()).toBe(124)
    expect((await t.f.repos.ibFillRepo.listForRun(t.runId))).toHaveLength(2)
  })

  test('the same total booked as one line of 24 by "Edit and book" is the same', async () => {
    const t = await bothBuys()
    const { main, average } = await twoRows(t)
    await settleByHand(t.run, A_DAY, { fills: [{ side: 'buy', shares: 24, price: '29.90' }] }, t.deps)
    expect(await view(t)).toEqual([[main, 'as-expected', 299_000n], [average, 'as-expected', 299_000n]])
  })

  test('the total booked with the kind main answers the main order, whose row is already booked; both rows are marked', async () => {
    const t = await bothBuys()
    const { main, average } = await twoRows(t)
    await t.fill('buy', 24, 299_000n, A_DAY, 'main')
    expect(await view(t)).toEqual([[main, 'already-booked', 299_000n], [average, 'as-expected', 299_000n]])
    expect(await t.shares()).toBe(124)
  })

  test('a second fill of a kind with only one such order is loose', async () => {
    const t = await bothBuys()
    // Ten shares for the average order: it differs, and no booked 12-share fill is its twin.
    const average = await t.pending({ shares: 10, price: 305_000n, orderPrice: 305_500n })
    await t.fill('buy', 12, 300_000n, A_DAY, 'main')
    expect(await view(t)).toEqual([[average, 'differs', null]])
    await t.fill('buy', 12, 299_500n, A_DAY, 'main')
    expect(await view(t)).toEqual([[average, 'differs', 299_500n]])
  })

  test('a fill with a kind and its order\'s shares and no order price is not loose: Filled as assumed marks nothing', async () => {
    const t = await bothBuys()
    await t.close(A_DAY, 310_200n)
    // The main buy is the only filled order; the owner books the day as assumed, and a row waits for the average order that did not fill.
    const unfilled = await t.pending({ shares: 10, price: 305_000n, orderPrice: 305_500n })
    await settleAsAssumed(t.run, A_DAY, t.deps)
    expect(await view(t)).toEqual([[unfilled, 'differs', null]])
    // The same for a typed fill of the order's own shares.
    await t.fill('buy', 12, 304_000n, A_DAY, 'average')
    expect(await view(t)).toEqual([[unfilled, 'already-booked', null]])
  })

  test('a loose buy does not mark the day\'s sell rows', async () => {
    const t = await bothBuys()
    const buy = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const sell = await t.pending({ side: 'sell', shares: 25, price: 332_000n }, false)
    await t.fill('buy', 24, 299_000n, A_DAY)
    expect((await view(t)).map(([id, , mark]) => [id, mark])).toEqual([[buy, 299_000n], [sell, null]])
  })

  test('the oldest loose fill of the day and side gives the price', async () => {
    const t = await bothBuys()
    const id = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    await t.fill('buy', 24, 299_000n, A_DAY)
    await t.fill('buy', 5, 298_000n, A_DAY)
    expect((await view(t))[0]![2]).toBe(299_000n)
    expect((await view(t))[0]![0]).toBe(id)
  })

  test('the loose mark is never stored, and a stored mark wins', async () => {
    const t = await bothBuys()
    const plain = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const marked = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n, dupPrice: 111_000n }, false)
    await t.fill('buy', 24, 299_000n, A_DAY)
    expect(await view(t)).toEqual([[plain, 'as-expected', 299_000n], [marked, 'as-expected', 111_000n]])
    expect((await t.f.repos.ibPendingRepo.get(t.runId, plain))!.dupPrice).toBeNull()
    expect((await t.f.repos.ibPendingRepo.get(t.runId, marked))!.dupPrice).toBe(111_000n)
  })

  test('a day with no sent orders: a booked fill with no kind marks the row of its side', async () => {
    const t = await bothBuys()
    const buy = await t.pending({ shares: 3, price: 320_000n, filledOn: A_NEXT })
    const sell = await t.pending({ side: 'sell', shares: 3, price: 320_000n, filledOn: A_NEXT }, false)
    await t.fill('buy', 5, 321_000n, A_NEXT)
    expect(await view(t)).toEqual([[buy, 'no-orders', 321_000n], [sell, 'no-orders', null]])
  })

  test('a day with orders and no close stored: a booked fill is tied to the sent orders; only one it cannot tie marks the rows', async () => {
    const t = await bothBuys()
    await t.sent(A_NEXT, DAY_ORDERS)
    const buy = await t.pending({ shares: 10, price: 320_000n, orderPrice: 305_500n, filledOn: A_NEXT })
    await t.fill('buy', 12, 321_000n, A_NEXT, 'main')
    expect(await view(t)).toEqual([[buy, 'not-checked', null]])
    await t.fill('buy', 5, 319_000n, A_NEXT)
    expect(await view(t)).toEqual([[buy, 'not-checked', 319_000n]])
  })

  test('a typed main fill of 24 against the day\'s main order of 12 is a day total: it stays loose before the close', async () => {
    const t = await bothBuys()
    await t.sent(A_NEXT, DAY_ORDERS)
    const buy = await t.pending({ shares: 12, price: 320_000n, orderPrice: 314_000n, filledOn: A_NEXT })
    await t.fill('buy', 24, 321_000n, A_NEXT, 'main')
    expect(await view(t)).toEqual([[buy, 'not-checked', 321_000n]])
  })

  test('a waiting row equal to a typed fill tied to its order is still held back by the current marks before the close', async () => {
    const t = await bothBuys()
    await t.sent(A_NEXT, DAY_ORDERS)
    const buy = await t.pending({ shares: 12, price: 321_000n, orderPrice: 314_000n, filledOn: A_NEXT })
    await t.fill('buy', 12, 321_000n, A_NEXT, 'main')
    expect(await view(t)).toEqual([[buy, 'not-checked', 321_000n]])
  })

  test('a take-profit booked at midday does not mark the day\'s other sells (#174.2)', async () => {
    const t = await bothBuys()
    await t.sent(A_NEXT, DAY_ORDERS)
    const quarter = await t.pending({ side: 'sell', shares: 25, price: 331_000n, orderPrice: 331_000n, filledOn: A_NEXT })
    await t.fill('sell', 75, 362_000n, A_NEXT, 'take-profit')
    expect(await view(t)).toEqual([[quarter, 'not-checked', null]])
  })

  test('a fill whose kind no sent order has is still loose before the close', async () => {
    const t = await bothBuys()
    await t.sent(A_NEXT, DAY_ORDERS)
    const buy = await t.pending({ shares: 10, price: 320_000n, orderPrice: 305_500n, filledOn: A_NEXT })
    await t.fill('buy', 3, 318_000n, A_NEXT, 'ladder')
    expect(await view(t)).toEqual([[buy, 'not-checked', 318_000n]])
  })
})
