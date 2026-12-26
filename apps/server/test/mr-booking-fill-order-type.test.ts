import { describe, test, expect } from 'bun:test'
import { emptyState } from '@st/core'
import { parseUsd } from '@st/core/money'
import type { ExtractResult } from '@st/ingest'
import { confirmMrPendingFill, ingestMrCapture, manualMrFill, seedMrRun, type PendingFillRow } from '../src/domain/mr/booking'
import { rebookMrFill } from '../src/domain/mr/recompute'
import { fakeRepos } from './booking-fakes'
import { D, heldRun, lastFill, lastFillId, orderOf, sellSetup, sellTyped, type Ord } from './mr-sell-fixture'
import { ev } from './mr-sell-attribute-fixture'

const STOP_TYPE = '매도/STOP(시장가)'
const held = [{ idx: 0, shares: 10, buy: '100.00' }]
const LEGS: Ord[] = [{ idx: 0, kind: 'sell_loc', price: '103.00' }, { idx: 0, kind: 'stop_sell', price: '97.00' }]

async function confirmed(fill: Extract<ExtractResult, { ok: true }>['fills'][number], overrides: Parameters<typeof confirmMrPendingFill>[1] = null, image = 'FILL-TYPE') {
  const run = await sellSetup(held, LEGS)
  const out = await ingestMrCapture(run.runId, { base64: image, mime: 'image/png' }, { ok: true, fills: [fill] }, run.deps) as { pending: PendingFillRow[] }
  await confirmMrPendingFill(out.pending[0]!.id, overrides, run.deps)
  return run
}

describe('a booked fill remembers the order it was booked with (#102)', () => {
  test('a sell confirmed from a screenshot stores the classified type and the order price and shares', async () => {
    const { f } = await confirmed({ side: 'sell', ticker: 'AAPL', shares: 4, price: '97.10', date: D, orderType: STOP_TYPE, orderPrice: '0.0000', orderedShares: 4 })
    expect(lastFill(f)).toMatchObject({ source: 'capture', orderType: 'stop', orderPrice: 0n, orderedShares: 4 })
  })

  test('a target keeps its order price', async () => {
    const { f } = await confirmed({ side: 'sell', ticker: 'AAPL', shares: 10, price: '103.00', date: D, orderType: '매도/LOC', orderPrice: '102.5000', orderedShares: 10 }, null, 'FILL-TARGET')
    expect(lastFill(f)).toMatchObject({ orderType: 'target', orderPrice: parseUsd('102.50'), orderedShares: 10 })
  })

  test('an unreadable order type is stored as unknown, with the values it came with', async () => {
    const { f } = await confirmed({ side: 'sell', ticker: 'AAPL', shares: 4, price: '97.10', date: D, orderType: '매도', orderedShares: 4 }, null, 'FILL-UNKNOWN')
    expect(lastFill(f)).toMatchObject({ orderType: 'unknown', orderPrice: null, orderedShares: 4 })
  })

  test('a web override of the shares and price changes the fill, not the screenshot\'s order values', async () => {
    const { f } = await confirmed(
      { side: 'sell', ticker: 'AAPL', shares: 4, price: '97.10', date: D, orderType: STOP_TYPE, orderPrice: '0.0000', orderedShares: 4 },
      { shares: 5, price: '97.20' }, 'FILL-OVERRIDE',
    )
    expect(lastFill(f)).toMatchObject({ shares: 5, price: parseUsd('97.20'), orderType: 'stop', orderedShares: 4 })
  })

  test('a screenshot row confirmed as a buy stores nothing about an order', async () => {
    const { f } = await confirmed({ side: 'sell', ticker: 'AAPL', shares: 3, price: '50.00', date: D, orderType: STOP_TYPE, orderedShares: 3 }, { side: 'buy' }, 'FILL-AS-BUY')
    expect(lastFill(f)).toMatchObject({ side: 'buy', orderType: null, orderPrice: null, orderedShares: null })
  })

  test('a confirmed buy stores its order evidence and order time', async () => {
    const { f } = await confirmed({ side: 'buy', ticker: 'AAPL', shares: 3, price: '50.00', date: D, orderType: '매수/LOC', orderPrice: '50.0000', orderedShares: 3, orderTime: '22:00:25' }, null, 'FILL-BUY')
    expect(lastFill(f)).toMatchObject({ side: 'buy', source: 'capture', orderType: 'unknown', orderPrice: parseUsd('50.00'), orderedShares: 3, orderTime: '22:00:25' })
  })

  test('a confirmed sell stores its order time', async () => {
    const { f } = await confirmed({ side: 'sell', ticker: 'AAPL', shares: 10, price: '103.00', date: D, orderType: '매도/LOC', orderPrice: '103.0000', orderedShares: 10, orderTime: '22:01:02' }, null, 'FILL-SELL-TIME')
    expect(lastFill(f)).toMatchObject({ orderType: 'target', orderTime: '22:01:02' })
  })

  test('a buy read without an order time stores null for it', async () => {
    const { f } = await confirmed({ side: 'buy', ticker: 'AAPL', shares: 3, price: '50.00', date: D, orderedShares: 3 }, null, 'FILL-BUY-NOTIME')
    expect(lastFill(f)).toMatchObject({ side: 'buy', orderTime: null, orderedShares: 3 })
  })

  test('ingestMrCapture keeps the order time it read on the row\'s read', async () => {
    const run = await sellSetup(held, LEGS)
    const fills = [
      { side: 'sell' as const, ticker: 'AAPL', shares: 4, price: '97.10', date: D, orderType: STOP_TYPE, orderTime: '22:00:25' },
      { side: 'sell' as const, ticker: 'AAPL', shares: 3, price: '97.20', date: D },
    ]
    await ingestMrCapture(run.runId, { base64: 'ING-TIME', mime: 'image/png' }, { ok: true, fills }, { ...run.deps, call: { id: 1, positionOf: (x) => fills.indexOf(x as typeof fills[number]) } })
    const rows = await run.deps.repos.pendingRepo.listPending()
    const reads = await run.deps.repos.captureReadRepo.forPending('mr', rows.map((r) => r.id))
    expect(rows.map((r) => reads.get(r.id)!.orderTime)).toEqual(['22:00:25', null])
  })

  test('a manual fill and a seed store null for all three', async () => {
    const { f, deps, runId } = await heldRun([{ shares: 10, price: '100.00', filledOn: '2026-11-01' }], LEGS)
    await manualMrFill(runId, { side: 'sell', shares: 4, price: '97.10', filledOn: D }, deps)
    expect(lastFill(f)).toMatchObject({ source: 'manual', orderType: null, orderPrice: null, orderedShares: null })

    const g = fakeRepos()
    const id = await g.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 's', poolCents: 1_000_000, costPpm: 0, initialRunState: emptyState(6) })
    await seedMrRun(id, { cashCents: 1000, buckets: [{ shares: 3, buyPrice: '10.00', filledOn: '2026-11-01' }] }, { repos: g.repos, today: D })
    expect(lastFill(g)).toMatchObject({ source: 'seed', orderType: null, orderPrice: null, orderedShares: null })
  })

  test('an edit keeps the stored type and values', async () => {
    const { f, deps, runId } = await heldRun([{ shares: 10, price: '100.00', filledOn: '2026-11-01' }], LEGS)
    await sellTyped(runId, 6, '97.10', deps, ev('stop', '0.00', 6))
    expect(lastFill(f)).toMatchObject({ orderType: 'stop', orderPrice: 0n, orderedShares: 6 })
    await rebookMrFill(runId, { fillId: lastFillId(f), shares: 6, priceStr: '97.20', feeCents: 0 }, deps)
    expect(lastFill(f)).toMatchObject({ price: parseUsd('97.20'), orderType: 'stop', orderPrice: 0n, orderedShares: 6 })
  })
})

describe('an edit that empties a bucket picks the order the way booking did (#102)', () => {
  const BUY = [{ shares: 10, price: '100.00', filledOn: '2026-11-01' }]

  test('a stop fill that printed above its trigger, edited to empty the bucket, flips the stop', async () => {
    const { f, deps, rec, runId } = await heldRun(BUY, LEGS)
    await sellTyped(runId, 6, '97.10', deps, ev('stop', '0.00', 6))
    expect(orderOf(f, 0, 'stop_sell').status).toBe('open')

    await rebookMrFill(runId, { fillId: lastFillId(f), shares: 10, priceStr: '97.10', feeCents: 0 }, deps)

    expect(orderOf(f, 0, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 0, 'sell_loc')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    expect(rec.siblings.map((s) => s.order.id)).toEqual([orderOf(f, 0, 'sell_loc').id])
  })

  test('a stop fill is not taken for the target a stop-priced edit now fits', async () => {
    const { f, deps, runId } = await heldRun(BUY, [{ idx: 0, kind: 'sell_loc', price: '97.00' }, { idx: 0, kind: 'stop_sell', price: '96.00' }])
    await sellTyped(runId, 6, '95.50', deps, ev('stop', '0.00', 6))

    await rebookMrFill(runId, { fillId: lastFillId(f), shares: 10, priceStr: '97.50', feeCents: 0 }, deps)

    expect(orderOf(f, 0, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 0, 'sell_loc')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
  })

  test('a fill with no stored type keeps the price fit: a manual sell at the stop price flips the stop', async () => {
    const { f, deps, runId } = await heldRun(BUY, LEGS)
    await manualMrFill(runId, { side: 'sell', shares: 6, price: '96.50', filledOn: D }, deps)

    await rebookMrFill(runId, { fillId: lastFillId(f), shares: 10, priceStr: '96.50', feeCents: 0 }, deps)

    expect(orderOf(f, 0, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 0, 'sell_loc').status).toBe('cancelled')
  })

  test('a fill with no stored type that fits no order flips none, as before', async () => {
    const { f, deps, rec, runId } = await heldRun(BUY, LEGS)
    await manualMrFill(runId, { side: 'sell', shares: 6, price: '97.10', filledOn: D }, deps)

    await rebookMrFill(runId, { fillId: lastFillId(f), shares: 10, priceStr: '97.10', feeCents: 0 }, deps)

    expect(f._stores.orders.filter((o) => o.status === 'filled')).toEqual([])
    expect(rec.siblings).toHaveLength(2)
  })
})
