import { describe, test, expect } from 'bun:test'
import { DomainError } from '@st/core'
import { parseUsd } from '@st/core/money'
import { confirmMrPendingFill } from '../src/domain/mr/booking'
import { applyMrCorrection, listOpenMrCorrections } from '../src/domain/mr/corrections'
import { serializeState } from './booking-fakes'
import { buy, captured, setup, stop, type BookedConflict, type Out } from './mr-capture-identity-fixture'
import { D, sellAt } from './mr-sell-fixture'

describe('the fee of a grown correction', () => {
  test('is worked out when the proposal is recorded, listed, and booked exactly as listed', async () => {
    const { f, deps, runId, read } = await setup()
    f._stores.runs.get(runId)!.costPpm = 300
    const first = await read(buy(4)) as { pending: Array<{ id: number }> }
    // The owner typed a real fee of $0.12 at confirm.
    await confirmMrPendingFill(first.pending[0]!.id, { feeCents: 12 }, deps)
    await read(buy(10))
    expect(f._stores.corrections[0]).toMatchObject({ bookedShares: 4, bookedFee: 12, proposedShares: 10, proposedFee: 15 })
    expect((await listOpenMrCorrections(deps)).map((c) => [c.bookedFee, c.proposedFee])).toEqual([[12, 15]])
    await applyMrCorrection(f._stores.corrections[0]!.id, deps)
    expect(captured(f)[0]).toMatchObject({ shares: 10, fee: 15 })
  })

  test('a fee read from the screenshot wins over the worked-out one', async () => {
    const { f, runId, book, read } = await setup()
    f._stores.runs.get(runId)!.costPpm = 300
    await book(buy(4))
    await read(buy(10, '22:00:25', { fee: '0.40' }))
    expect(f._stores.corrections[0]).toMatchObject({ proposedShares: 10, proposedFee: 40 })
  })

  test('a price-only correction still proposes no fee', async () => {
    const { f, runId, book, read } = await setup()
    f._stores.runs.get(runId)!.costPpm = 300
    await book(buy(4))
    await read(buy(4, '22:00:25', { price: '50.50' }))
    expect(f._stores.corrections[0]).toMatchObject({ proposedShares: null, proposedFee: null })
  })
})

describe('several booked fills of one order', () => {
  const seedTwo = async (f: Awaited<ReturnType<typeof setup>>['f'], runId: number) => {
    for (const shares of [3, 4]) {
      await f.repos.fillRepo.insert({
        runId, bucketIdx: 1, side: 'buy', ticker: 'AAPL', shares, price: parseUsd('50.00'), fee: 0, filledOn: D, source: 'capture',
        orderType: 'unknown', orderPrice: parseUsd('50.00'), orderedShares: 10, orderTime: '22:00:25',
      })
    }
  }

  test('booked 3 + 4: a read of 7 or fewer is dropped, a read of 10 is flagged without a share proposal', async () => {
    const { f, runId, read } = await setup()
    await seedTwo(f, runId)
    expect(await read(buy(7))).toBe('duplicate')
    expect(await read(buy(5))).toBe('duplicate')
    const out = await read(buy(10)) as Out & { conflicts: BookedConflict[] }
    expect(out.pending).toBeUndefined()
    expect(out.conflicts.length).toBe(1)
    const c = out.conflicts[0]!
    expect(c).toMatchObject({ matchedKind: 'booked', shares: 10, correction: { id: null, status: 'several' }, several: { count: 2, shares: 7 } })
    expect(c.grewFrom).toBeUndefined()
    expect(f._stores.corrections.length).toBe(0)
    expect(f._stores.pending.length).toBe(0)
  })
})

describe('a grown sell correction the replay refuses', () => {
  test('is a 422 refusal: nothing is written and the correction stays open', async () => {
    const { f, deps, runId, book, read } = await setup()
    await book(stop(4))
    const out = await read(stop(10)) as { conflicts: BookedConflict[] }
    const id = out.conflicts[0]!.correction!.id!
    // The rest of the bucket is sold first, so the replay finds this fill's bucket empty.
    await sellAt(runId, 6, '97.00', deps)
    const before = { ledger: f._stores.ledger.length, state: serializeState(await f.repos.bucketRepo.loadState(runId)), orders: f._stores.orders.map((o) => o.status) }

    const refusal = await applyMrCorrection(id, deps).catch((e: unknown) => e)
    expect(refusal).toBeInstanceOf(DomainError)
    expect((refusal as DomainError).kind).toBe('bucket-not-held')

    expect(f._stores.corrections.find((c) => c.id === id)!.status).toBe('open')
    expect(captured(f)[0]!.shares).toBe(4)
    expect(f._stores.ledger.length).toBe(before.ledger)
    expect(serializeState(await f.repos.bucketRepo.loadState(runId))).toBe(before.state)
    expect(f._stores.orders.map((o) => o.status)).toEqual(before.orders)
  })
})
