import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import { manualMrFill } from '../src/domain/mr/booking'
import { D, Y, book43, held43, sellSetup, sellAt, sellTyped, orderOf, fillsOf, heldShares, lastFill } from './mr-sell-fixture'
import { ev } from './mr-sell-attribute-fixture'

const STOP = ev('stop')
const TARGET = ev('target')
const TARGET_103 = ev('target', '103.00')

describe('stale legs on the fill day (#53)', () => {
  const lateFixture = () => sellSetup(held43, [...book43(Y, 'stale'), ...book43(D, 'open')])

  test('a late fill after the morning roll books to the leg that took it and pulls only that bucket\'s legs for today', async () => {
    const { f, deps, rec, runId } = await lateFixture()
    await sellTyped(runId, 10, '91.20', deps, TARGET, Y)
    expect(fillsOf(f)).toEqual([[10, 9]])
    expect(orderOf(f, 9, 'sell_loc', Y).status).toBe('filled')
    expect(orderOf(f, 9, 'stop_sell', Y)).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    expect(orderOf(f, 0, 'sell_loc', Y).status).toBe('stale')
    expect(orderOf(f, 0, 'stop_sell', Y).status).toBe('stale')
    expect(orderOf(f, 9, 'sell_loc')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    expect(orderOf(f, 9, 'stop_sell')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    expect(orderOf(f, 0, 'sell_loc').status).toBe('open')
    expect(orderOf(f, 0, 'stop_sell').status).toBe('open')
    expect(rec.siblings.map((s) => s.order.id)).toEqual([orderOf(f, 9, 'sell_loc').id, orderOf(f, 9, 'stop_sell').id])
    expect(rec.attributions).toEqual([])
  })

  test('the sibling stale leg is cancelled silently, so a rebuy of the bucket cannot let it absorb a second late fill', async () => {
    const held = Array.from({ length: 10 }, (_, idx) => ({ idx, shares: 10, buy: '88.00' }))
    const { f, deps, rec, runId } = await sellSetup(held, [
      { idx: 9, kind: 'sell_loc', price: '91.00', tradeDate: Y, status: 'stale' },
      { idx: 9, kind: 'stop_sell', price: '85.40', tradeDate: Y, status: 'stale' },
      { idx: 8, kind: 'stop_sell', price: '85.50', tradeDate: Y, status: 'stale' },
    ])
    await sellTyped(runId, 10, '91.20', deps, TARGET, Y)
    expect(fillsOf(f)).toEqual([[10, 9]])
    expect(orderOf(f, 9, 'stop_sell', Y)).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    expect(rec.siblings).toEqual([])
    await manualMrFill(runId, { side: 'buy', price: '88.00', shares: 10, filledOn: D }, deps)
    expect((await heldShares(f, runId))[9]).toBe(10)
    await sellTyped(runId, 10, '85.00', deps, STOP, Y)
    expect(fillsOf(f)).toEqual([[10, 9], [10, 8]])
    expect(orderOf(f, 8, 'stop_sell', Y).status).toBe('filled')
    expect(orderOf(f, 9, 'stop_sell', Y).status).toBe('cancelled')
    expect(rec.attributions).toEqual([])
  })

  test('a partial late fill leaves the stale leg stale and cancels nothing', async () => {
    const { f, deps, rec, runId } = await lateFixture()
    const before = f._stores.orders.map((o: any) => o.status)
    await sellTyped(runId, 4, '91.20', deps, TARGET, Y)
    expect((await heldShares(f, runId))[9]).toBe(6)
    expect(f._stores.orders.map((o: any) => o.status)).toEqual(before)
    expect(rec.siblings).toEqual([])
  })

  test('a stale target on a bucket emptied since is not a candidate', async () => {
    const { f, deps, runId } = await sellSetup(
      [{ idx: 1, shares: 10, buy: '96.00' }],
      [{ idx: 0, kind: 'sell_loc', price: '103.00', status: 'stale', tradeDate: Y }, { idx: 1, kind: 'sell_loc', price: '99.00', status: 'stale', tradeDate: Y }],
    )
    await sellTyped(runId, 5, '103.00', deps, ev('target', '103.00'), Y)
    expect(fillsOf(f)).toEqual([[5, 1]])
    expect((await heldShares(f, runId))[1]).toBe(5)
    expect(f._stores.orders.map((o: any) => o.status)).toEqual(['stale', 'stale'])
  })
})

describe('a partial fill keeps its order open (#54)', () => {
  test('two partials of one stop both book to its bucket', async () => {
    const { f, deps, rec, runId } = await sellSetup(held43, book43())
    await sellTyped(runId, 4, '96.50', deps, STOP)
    expect(orderOf(f, 0, 'stop_sell').status).toBe('open')
    expect(orderOf(f, 0, 'sell_loc').status).toBe('open')
    expect(rec.siblings).toEqual([])
    await sellTyped(runId, 6, '96.50', deps, STOP)
    expect(fillsOf(f)).toEqual([[4, 0], [6, 0]])
    expect(orderOf(f, 0, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 0, 'sell_loc')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    expect(orderOf(f, 9, 'sell_loc').status).toBe('open')
    expect(orderOf(f, 9, 'stop_sell').status).toBe('open')
    expect((await heldShares(f, runId))[9]).toBe(10)
    expect(rec.attributions).toEqual([])
  })

  test('two buckets sharing a target price take partials in bucket order', async () => {
    const { f, deps, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 1, shares: 10, buy: '100.00' }],
      [0, 1].flatMap((idx) => [{ idx, kind: 'sell_loc' as const, price: '103.00' }, { idx, kind: 'stop_sell' as const, price: '97.00' }]),
    )
    for (const n of [4, 6, 10]) await sellTyped(runId, n, '103.20', deps, TARGET_103)
    expect(fillsOf(f)).toEqual([[4, 0], [6, 0], [10, 1]])
    expect(orderOf(f, 0, 'sell_loc').status).toBe('filled')
    expect(orderOf(f, 1, 'sell_loc').status).toBe('filled')
    expect(orderOf(f, 0, 'stop_sell').status).toBe('cancelled')
    expect(orderOf(f, 1, 'stop_sell').status).toBe('cancelled')
  })

  test('after a partial, a same-price fill too big for what is left goes to the other bucket at that price', async () => {
    const { f, deps, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 1, shares: 12, buy: '100.00' }],
      [{ idx: 0, kind: 'sell_loc', price: '103.00' }, { idx: 1, kind: 'sell_loc', price: '103.00' }],
    )
    await sellTyped(runId, 4, '103.00', deps, TARGET_103)
    await sellTyped(runId, 10, '103.00', deps, TARGET_103)
    expect(fillsOf(f)).toEqual([[4, 0], [10, 1]])
    expect(orderOf(f, 0, 'sell_loc').status).toBe('open')
    expect(orderOf(f, 1, 'sell_loc').status).toBe('open')
    expect((await heldShares(f, runId)).slice(0, 2)).toEqual([6, 2])
  })
})

describe('sell matching with target and stop legs', () => {
  test('a target fill books to a target, not to a loose stop on another bucket', async () => {
    // bucket 0: buy 100.00, stop trigger 97.00; bucket 9: buy 90.00, target limit 91.00. 91.50 is also <= 97.00.
    const { f, deps, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 9, shares: 10, buy: '90.00' }],
      [
        { idx: 0, kind: 'sell_loc', price: '103.00' }, { idx: 0, kind: 'stop_sell', price: '97.00' },
        { idx: 9, kind: 'sell_loc', price: '91.00' }, { idx: 9, kind: 'stop_sell', price: '87.00' },
      ],
    )
    await sellTyped(runId, 10, '91.50', deps, TARGET)
    expect(lastFill(f).bucketIdx).toBe(9)
    expect(orderOf(f, 9, 'sell_loc').status).toBe('filled')
    expect(orderOf(f, 0, 'stop_sell').status).toBe('open')
    expect(orderOf(f, 0, 'sell_loc').status).toBe('open')
  })

  test('a buy order is never evidence for a sell, so the bucket with a fitting stop takes it', async () => {
    // Bucket 0 holds enough and its buy_loc limit (90.00) is under the fill, so a buy order read as a target would fit and make this ambiguous.
    const { f, deps, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 3, shares: 10, buy: '96.00' }],
      [{ idx: 3, kind: 'stop_sell', price: '93.00' }],
    )
    await f.repos.orderRepo.insertMany([{ runId, tradeDate: D, kind: 'buy_loc', bucketIdx: 0, limitPrice: parseUsd('90.00'), shares: 10, status: 'open' }])
    await sellAt(runId, 10, '92.50', deps)
    expect(lastFill(f).bucketIdx).toBe(3)
    expect(orderOf(f, 3, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 0, 'buy_loc').status).toBe('open')
  })

  test('market_sell still matches at any price', async () => {
    const { f, deps, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 2, shares: 10, buy: '100.00' }],
      [{ idx: 2, kind: 'market_sell', price: '0' }],
    )
    await sellAt(runId, 10, '50.00', deps)
    expect(lastFill(f).bucketIdx).toBe(2)
    expect(orderOf(f, 2, 'market_sell').status).toBe('filled')
  })
})
