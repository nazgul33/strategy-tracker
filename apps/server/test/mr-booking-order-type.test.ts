import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import { confirmMrPendingFill } from '../src/domain/mr/booking'
import { seedRead } from './read-seed'
import type { NewCaptureRead } from '../src/domain/vision-records-types'
import { D, book43, held1, held43, pair, sellSetup, sellTyped, orderOf, fillsOf, heldShares, lastFill, type Fakes } from './mr-sell-fixture'
import { ev } from './mr-sell-attribute-fixture'

const STOP = '매도/STOP(시장가)'

// A waiting sell and, for `order`, its read (what the screenshot said about the order).
const pendingSell = async (f: Fakes, runId: number, over: Record<string, unknown> = {}, order: Partial<NewCaptureRead> | null = null) => {
  const id = await f.repos.pendingRepo.insert({
    runId, captureId: null, bucketIdx: null, side: 'sell', ticker: 'AAPL', shares: 10, price: parseUsd('96.50'), fee: null,
    filledOn: D, status: 'pending', ...over,
  })
  if (order !== null) await seedRead(f._stores.records.captureReadRepo, 'mr', id, { side: 'sell', shares: 10, price: parseUsd('96.50'), ...order })
  return id
}

describe('a pending sell is attributed by its screenshot order type', () => {
  test('a typed pending sell books by its type', async () => {
    const { f, deps, rec, runId } = await sellSetup(held43, book43())
    const pid = await pendingSell(f, runId, {}, { orderType: STOP })
    await confirmMrPendingFill(pid, null, deps)
    expect(lastFill(f)).toMatchObject({ bucketIdx: 0, side: 'sell', shares: 10 })
    expect(orderOf(f, 0, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 0, 'sell_loc')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    expect(orderOf(f, 9, 'sell_loc').status).toBe('open')
    expect(orderOf(f, 9, 'stop_sell').status).toBe('open')
    expect(rec.attributions).toEqual([])
    expect(rec.siblings.map((s) => s.order.id)).toEqual([orderOf(f, 0, 'sell_loc').id])
  })

  test('the same row without an order type needs a choice', async () => {
    const { f, deps, runId } = await sellSetup(held43, book43())
    const pid = await pendingSell(f, runId)
    const before = { held: await heldShares(f, runId), statuses: f._stores.orders.map((o) => o.status) }
    await expect(confirmMrPendingFill(pid, null, deps)).rejects.toMatchObject({ kind: 'choose-bucket' })
    expect(f._stores.pending.find((p) => p.id === pid)!.status).toBe('pending')
    expect(f._stores.fills).toHaveLength(0)
    expect(f._stores.ledger).toHaveLength(0)
    expect(await heldShares(f, runId)).toEqual(before.held)
    expect(f._stores.orders.map((o) => o.status)).toEqual(before.statuses)

    await confirmMrPendingFill(pid, { bucketIdx: 0 }, deps)
    expect(fillsOf(f)).toEqual([[10, 0]])
    expect(f._stores.pending.find((p) => p.id === pid)!.status).toBe('confirmed')
  })

  test('an ordered-shares pick sends the notice', async () => {
    const { f, deps, rec, runId } = await sellSetup(
      [{ idx: 0, shares: 4, buy: '100.00' }, { idx: 1, shares: 4, buy: '100.00' }],
      [{ idx: 0, kind: 'stop_sell', price: '97.00', shares: 10 }, { idx: 1, kind: 'stop_sell', price: '97.00', shares: 4 }],
    )
    const pid = await pendingSell(f, runId, { shares: 4 }, { orderType: STOP, orderedShares: 10 })
    await confirmMrPendingFill(pid, null, deps)
    expect(fillsOf(f)).toEqual([[4, 0]])
    expect(rec.attributions).toHaveLength(1)
    expect(rec.attributions[0]!.attribution).toMatchObject({ rule: 'ordered-shares', order: { price: null, shares: 10 }, chosen: { bucketIdx: 0 }, alternatives: [{ bucketIdx: 1 }] })
  })

  test('quantity and price edited before confirm still use the screenshot\'s order type', async () => {
    const { f, deps, runId } = await sellSetup(held43, book43())
    const pid = await pendingSell(f, runId, {}, { orderType: STOP })
    await confirmMrPendingFill(pid, { shares: 5, price: '96.40' }, deps)
    expect(fillsOf(f)).toEqual([[5, 0]])
    expect((await heldShares(f, runId))[0]).toBe(5)
  })

  test('a row confirmed as a buy ignores the order type', async () => {
    const { f, deps, rec, runId } = await sellSetup(held43, book43())
    const pid = await pendingSell(f, runId, {}, { orderType: STOP })
    await confirmMrPendingFill(pid, { side: 'buy' }, deps)
    expect(lastFill(f)).toMatchObject({ side: 'buy', bucketIdx: 1 })
    expect(f._stores.orders.every((o) => o.status === 'open')).toBe(true)
    expect(rec.attributions).toEqual([])
  })
})

describe('sell attribution to the order of the screenshot\'s type', () => {
  test('two stops possible: the nearest trigger wins and the alternatives are listed nearest first, whatever the insertion order', async () => {
    const { f, deps, rec, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 1, shares: 10, buy: '100.00' }, { idx: 2, shares: 10, buy: '100.00' }],
      [{ idx: 2, kind: 'stop_sell', price: '102.00' }, { idx: 1, kind: 'stop_sell', price: '99.00' }, { idx: 0, kind: 'stop_sell', price: '97.00' }],
    )
    await sellTyped(runId, 10, '96.50', deps, ev('stop'))
    expect(lastFill(f).bucketIdx).toBe(0)
    expect(orderOf(f, 0, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 1, 'stop_sell').status).toBe('open')
    expect(rec.attributions).toHaveLength(1)
    expect(rec.attributions[0]).toMatchObject({
      runId,
      attribution: {
        shares: 10,
        price: parseUsd('96.50'),
        rule: 'price',
        chosen: { orderId: orderOf(f, 0, 'stop_sell').id, bucketIdx: 0, kind: 'stop_sell', limitPrice: parseUsd('97.00'), distance: parseUsd('0.50') },
      },
    })
    expect(rec.attributions[0]!.attribution.alternatives).toMatchObject([
      { bucketIdx: 1, kind: 'stop_sell', limitPrice: parseUsd('99.00'), distance: parseUsd('2.50') },
      { bucketIdx: 2, kind: 'stop_sell', limitPrice: parseUsd('102.00'), distance: parseUsd('5.50') },
    ])
  })
})

describe('a typed sell with no order of its kind', () => {
  test('a market sell on a bucket holding only a target and a stop needs a choice, then cancels both and flips neither', async () => {
    const { f, deps, rec, runId } = await sellSetup(held1, pair)
    const pid = await pendingSell(f, runId, { price: parseUsd('104.00') }, { orderType: '매도/보통(시장가)' })
    await expect(confirmMrPendingFill(pid, null, deps)).rejects.toMatchObject({ kind: 'choose-bucket' })

    await confirmMrPendingFill(pid, { bucketIdx: 1 }, deps)
    expect(fillsOf(f)).toEqual([[10, 1]])
    for (const kind of ['sell_loc', 'stop_sell']) {
      expect(orderOf(f, 1, kind)).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    }
    expect(f._stores.orders.some((o) => o.status === 'filled')).toBe(false)
    expect(rec.siblings.map((s) => s.order.kind).sort()).toEqual(['sell_loc', 'stop_sell'])
  })
})
