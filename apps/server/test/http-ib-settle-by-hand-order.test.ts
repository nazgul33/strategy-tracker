import { describe, expect, it } from 'bun:test'
import { A_DAY, DAY_ORDERS, order } from './ib-assumed-fixture'
import { assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'

/** A line of the dialog with no fee: the cycle's rate gives it, as it gave the assumed fill's. */
const line = (side: 'buy' | 'sell', shares: number, price: string, orderKind?: string) => ({ side, shares, price, ...(orderKind === undefined ? {} : { orderKind }) })
const stored = (s: AssumedHttp) => s.f.ib.fills.slice(1).map((f) => [f.id, f.side, f.shares, f.orderKind])
const booksAndOrders = async (s: AssumedHttp) => {
  const d = await s.detail()
  return { books: d.books, orders: d.plan.orders }
}

/** 100 shares held; Monday's close is $31.02 with a high of $36.50: the take-profit sell of 75 at $36.20 and the main buy of 12 both fill. */
async function monday() {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 365_000n)
  return s
}

describe('IB "Edit and book": a limit order fills before the close fills', () => {
  it('the assumed lines in the order they were sent leave the books and the next orders as they were', async () => {
    const s = await monday()
    const before = await booksAndOrders(s)
    expect(before.books.shares).toBe(100 - 75 + 12)
    const res = await s.settleByHand(A_DAY, [line('buy', 12, '31.02', 'main'), line('sell', 75, '36.2', 'take-profit')])
    expect(res.status).toBe(201)
    expect(await booksAndOrders(s)).toEqual(before)
    // The take-profit fill is stored first, the way the day's assumption counts it.
    expect(stored(s)).toEqual([[res.body.ids[0], 'sell', 75, 'take-profit'], [res.body.ids[1], 'buy', 12, 'main']])
    expect(res.body.ids[0]).toBeLessThan(res.body.ids[1])
  })

  it('a body that is limit-first already is stored as given', async () => {
    const s = await monday()
    const res = await s.settleByHand(A_DAY, [line('sell', 75, '36.2', 'take-profit'), line('buy', 12, '31.02', 'main')])
    expect(res.status).toBe(201)
    expect(stored(s)).toEqual([[res.body.ids[0], 'sell', 75, 'take-profit'], [res.body.ids[1], 'buy', 12, 'main']])
  })

  it('the others keep the order given, and a fill with no order kind keeps its place among them', async () => {
    const s = await monday()
    const res = await s.settleByHand(A_DAY, [
      line('buy', 1, '31.02'), line('buy', 2, '31.02', 'main'), line('sell', 5, '36.2', 'take-profit'), line('buy', 3, '31.02', 'average'), line('buy', 4, '31.02'),
    ])
    expect(res.status).toBe(201)
    expect(stored(s).map((f) => [f[2], f[3]])).toEqual([[5, 'take-profit'], [1, null], [2, 'main'], [3, 'average'], [4, null]])
  })

  it('a day whose sent orders cannot be read keeps the order given', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, 'not json')
    await s.close(A_DAY, 310_200n, 365_000n)
    const res = await s.settleByHand(A_DAY, [line('buy', 12, '31.02', 'main'), line('sell', 75, '36.2', 'take-profit')])
    expect(res.status).toBe(201)
    expect(stored(s).map((f) => f[3])).toEqual(['main', 'take-profit'])
  })

  it('a fill whose kind is not a limit order of that day stays among the others', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'moc', 'quarter', null, 5)])
    await s.close(A_DAY, 310_200n, 365_000n)
    const res = await s.settleByHand(A_DAY, [line('buy', 12, '31.02', 'main'), line('sell', 75, '36.2', 'take-profit')])
    expect(res.status).toBe(201)
    expect(stored(s).map((f) => f[3])).toEqual(['main', 'take-profit'])
  })
})
