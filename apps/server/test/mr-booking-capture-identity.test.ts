import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import type { CaptureConflict, PendingFillRow } from '../src/domain/mr/booking'
import { applyMrCorrection, listOpenMrCorrections } from '../src/domain/mr/corrections'
import { rebookMrFill } from '../src/domain/mr/recompute'
import { buy, captured, setup, stop, type BookedConflict, type Out } from './mr-capture-identity-fixture'
import { D } from './mr-sell-fixture'

describe('MR matches a re-captured order by its identity', () => {
  test('a buy of 4 then 10 gives a correction and no new row', async () => {
    const { f, book, read } = await setup()
    await book(buy(4))
    const out = await read(buy(10)) as { conflicts: BookedConflict[] }
    expect(captured(f).length).toBe(1)
    expect(f._stores.pending.filter((p) => p.status === 'pending').length).toBe(0)
    expect(out.conflicts.length).toBe(1)
    expect(out.conflicts[0]).toMatchObject({ matchedKind: 'booked', shares: 10, grewFrom: 4, bookedId: captured(f)[0]!.id, correction: { status: 'open' } })
    expect(f._stores.corrections.length).toBe(1)
    expect(f._stores.corrections[0]).toMatchObject({ fillId: captured(f)[0]!.id, bookedShares: 4, proposedShares: 10, proposedPrice: parseUsd('50.00'), status: 'open' })
  })

  test('10 then 4 is dropped', async () => {
    const { f, book, read } = await setup()
    await book(buy(10))
    expect(await read(buy(4))).toBe('duplicate')
    expect(captured(f).length).toBe(1)
    expect(f._stores.corrections.length).toBe(0)
    expect(f._stores.pending.filter((p) => p.status === 'pending').length).toBe(0)
  })

  test('a stop with order price 0 is identified', async () => {
    const { f, book, read } = await setup()
    await book(stop(4))
    const out = await read(stop(10)) as { conflicts: BookedConflict[] }
    expect(out.conflicts[0]).toMatchObject({ matchedKind: 'booked', grewFrom: 4 })
    expect(f._stores.corrections[0]).toMatchObject({ bookedShares: 4, proposedShares: 10 })
    expect(captured(f).length).toBe(1)
  })

  test('two stops with different times are not merged', async () => {
    const { f, book, read } = await setup()
    await book(stop(4, '22:00:25'))
    // The same executed shares and price, another order time: another order, never a duplicate of the booked one.
    const out = await read(stop(4, '22:07:31')) as { pending: PendingFillRow[] }
    expect(out.pending.length).toBe(1)
    expect(f._stores.corrections.length).toBe(0)
    // And a grown read of the second order does not touch the first booked fill.
    const grown = await read(stop(6, '22:07:31')) as { conflicts: CaptureConflict[] }
    expect(grown.conflicts[0]).toMatchObject({ matchedKind: 'pending', pendingId: out.pending[0]!.id, grewFrom: 4 })
    expect(f._stores.corrections.length).toBe(0)
  })

  test('a grown read against a waiting row writes no row and sends the line', async () => {
    const { f, read } = await setup()
    const first = await read(buy(4)) as { pending: PendingFillRow[] }
    const out = await read(buy(10)) as { conflicts: CaptureConflict[]; pending?: unknown }
    expect(out.pending).toBeUndefined()
    expect(out.conflicts).toEqual([{
      side: 'buy', ticker: 'AAPL', shares: 10, extractedPrice: '50.00', extractedFee: null, filledOn: D,
      matchedKind: 'pending', pendingId: first.pending[0]!.id, pendingPrice: '50.00', grewFrom: 4,
    }])
    expect(f._stores.pending.length).toBe(1)
    expect(f._stores.corrections.length).toBe(0)
  })

  test('an older view against a waiting row is dropped', async () => {
    const { f, read } = await setup()
    await read(buy(10))
    expect(await read(buy(4))).toBe('duplicate')
    expect(f._stores.pending.length).toBe(1)
  })

  test('the same identity at the same shares and price is a duplicate', async () => {
    const { f, book, read } = await setup()
    await book(buy(4))
    expect(await read(buy(4))).toBe('duplicate')
    expect(f._stores.corrections.length).toBe(0)
  })

  test('the same shares at another price is a price correction that keeps the shares', async () => {
    const { f, book, read } = await setup()
    await book(buy(4))
    const out = await read(buy(4, '22:00:25', { price: '50.50' })) as { conflicts: BookedConflict[] }
    expect(out.conflicts[0]!.grewFrom).toBeUndefined()
    expect(f._stores.corrections[0]).toMatchObject({ proposedShares: null, proposedPrice: parseUsd('50.50') })
  })

  test('a dismissed grown correction does not hide another grown read', async () => {
    const { f, book, read } = await setup()
    await book(buy(4))
    const a = await read(buy(10)) as { conflicts: BookedConflict[] }
    await f.repos.correctionRepo.decide(a.conflicts[0]!.correction!.id!, 'dismissed')
    const again = await read(buy(10)) as { conflicts: BookedConflict[] }
    expect(again.conflicts[0]!.correction).toEqual({ id: a.conflicts[0]!.correction!.id!, status: 'dismissed' })
    const more = await read(buy(12)) as { conflicts: BookedConflict[] }
    expect(more.conflicts[0]!.correction!.status).toBe('open')
    expect(f._stores.corrections.length).toBe(2)
  })

  test('an unidentified fill keeps today\'s rules', async () => {
    const { f, runId, book, read } = await setup()
    await book(buy(4))
    // No order time read: not identified, so the shares differ and it is a new row, as before.
    const noTime = await read(buy(10, '', { orderTime: undefined })) as { pending: PendingFillRow[] }
    expect(noTime.pending.length).toBe(1)
    expect(f._stores.corrections.length).toBe(0)
    // An unidentified booked fill dedupes by the exact key, as before.
    await f.repos.fillRepo.insert({ runId, bucketIdx: 0, side: 'buy', ticker: 'AAPL', shares: 7, price: parseUsd('51.00'), fee: 0, filledOn: D, source: 'manual' })
    expect(await read(buy(7, '22:00:25', { price: '51.00', orderedShares: 7 }))).toBe('duplicate')
  })

  test('a booked fill without an order time stays unidentified', async () => {
    const { f, runId, read } = await setup()
    await f.repos.fillRepo.insert({
      runId, bucketIdx: 0, side: 'buy', ticker: 'AAPL', shares: 4, price: parseUsd('50.00'), fee: 0, filledOn: D, source: 'capture',
      orderType: 'unknown', orderPrice: parseUsd('50.00'), orderedShares: 10, orderTime: null,
    })
    const out = await read(buy(10)) as { pending: PendingFillRow[] }
    expect(out.pending.length).toBe(1)
    expect(f._stores.corrections.length).toBe(0)
  })

  test('a buy and a sell of one identity never match each other', async () => {
    const { f, book, read } = await setup()
    await book(buy(4))
    const out = await read({ ...buy(10), side: 'sell' }) as { pending: PendingFillRow[] }
    expect(out.pending.length).toBe(1)
    expect(f._stores.corrections.length).toBe(0)
  })

  test('two reads of one identity in one image are twins: they take today\'s rules', async () => {
    const { f, book, read } = await setup()
    await book(buy(4))
    const out = await read(buy(4), buy(4)) as { pending: PendingFillRow[] }
    expect(out.pending.length).toBe(1)
    expect(f._stores.corrections.length).toBe(0)
  })
})

describe('applying a grown correction', () => {
  test('applying a sell correction from 4 to 10 empties the bucket and retires its legs', async () => {
    const { f, deps, runId, rec, book, read } = await setup()
    await book(stop(4))
    expect((await f.repos.bucketRepo.loadState(runId)).buckets[0]).toMatchObject({ state: 'held', shares: 6 })
    const out = await read(stop(10)) as { conflicts: BookedConflict[] }
    const id = out.conflicts[0]!.correction!.id!
    const cash = (await f.repos.bucketRepo.loadState(runId)).cashCents

    const applied = await applyMrCorrection(id, deps)

    expect(captured(f)[0]).toMatchObject({ shares: 10, price: parseUsd('97.10') })
    expect((await f.repos.bucketRepo.loadState(runId)).buckets[0]!.state).toBe('empty')
    expect(f._stores.orders.map((o) => o.status)).toEqual(['cancelled', 'filled'])
    expect(rec.siblings.length).toBe(1)
    expect(applied.deltaCents).toBe(58260)
    expect((await f.repos.bucketRepo.loadState(runId)).cashCents - cash).toBe(applied.deltaCents)
    expect(f._stores.corrections.find((c) => c.id === id)!.status).toBe('applied')
    expect(captured(f).length).toBe(1)
  })

  test('a grown buy correction applies the proposed shares', async () => {
    const { f, deps, runId, book, read } = await setup()
    await book(buy(4))
    const out = await read(buy(10)) as { conflicts: BookedConflict[] }
    await applyMrCorrection(out.conflicts[0]!.correction!.id!, deps)
    expect(captured(f)[0]).toMatchObject({ shares: 10, price: parseUsd('50.00'), fee: 0 })
    expect((await f.repos.bucketRepo.loadState(runId)).buckets[1]!.shares).toBe(10)
  })

  test('a grown correction carries the screenshot fee', async () => {
    const { f, deps, book, read } = await setup()
    await book(buy(4))
    const out = await read(buy(10, '22:00:25', { fee: '1.23' })) as { conflicts: BookedConflict[] }
    await applyMrCorrection(out.conflicts[0]!.correction!.id!, deps)
    expect(captured(f)[0]).toMatchObject({ shares: 10, fee: 123 })
  })

  test('the stale check covers shares', async () => {
    const { f, deps, runId, book, read } = await setup()
    await book(buy(4))
    const out = await read(buy(10)) as { conflicts: BookedConflict[] }
    const id = out.conflicts[0]!.correction!.id!
    expect((await listOpenMrCorrections(deps)).map((c) => [c.id, c.stale, c.proposedShares])).toEqual([[id, false, 10]])
    await rebookMrFill(runId, { fillId: captured(f)[0]!.id, shares: 5, priceStr: '50.00', feeCents: 0 }, deps)
    expect((await listOpenMrCorrections(deps)).map((c) => [c.id, c.stale])).toEqual([[id, true]])
    await expect(applyMrCorrection(id, deps)).rejects.toMatchObject({ kind: 'correction-stale' })
  })
})
