import { describe, expect, test } from 'bun:test'
import { parseUsd } from '@st/core'
import { confirmPendingFill, manualFill, seedRun } from '../src/domain/booking'
import { NO_SNAPSHOT } from './booking-fakes'
import { D, sellSetup, type Fakes } from './sell-fixture'

const REFUSED = { kind: 'invalid-fill-date' }
const BAD: unknown[] = ['2026-02-30', ' 2000-01-01', '2026-11-1', 'tomorrow', '', undefined, null, 20261110]

const snapshot = async (f: Fakes, runId: number) => structuredClone({
  fills: f._stores.fills, ledger: f._stores.ledger, orders: f._stores.orders, pending: f._stores.pending,
  state: await f.repos.bucketRepo.loadState(runId),
})

describe('booking refuses a trade date that is not a real YYYY-MM-DD date (#105)', () => {
  test('a manual fill with a malformed date is refused and writes nothing', async () => {
    const { f, deps, runId } = await sellSetup([], [])
    const before = await snapshot(f, runId)
    for (const filledOn of BAD) {
      await expect(manualFill(runId, { side: 'buy', shares: 10, price: '100.00', filledOn: filledOn as string }, deps)).rejects.toMatchObject(REFUSED)
    }
    expect(await snapshot(f, runId)).toEqual(before)
  })

  test('a pending confirm with a malformed filledOn override is refused and the row stays pending', async () => {
    const { f, deps, runId } = await sellSetup([], [])
    const id = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 10, price: parseUsd('100.00'), fee: null, filledOn: D, status: 'pending', ...NO_SNAPSHOT })
    const before = await snapshot(f, runId)
    for (const filledOn of BAD.filter((v) => v != null)) {
      await expect(confirmPendingFill(id, { filledOn: filledOn as string }, deps)).rejects.toMatchObject(REFUSED)
    }
    expect(await snapshot(f, runId)).toEqual(before)
    expect(f._stores.pending[0]!.status).toBe('pending')
  })

  test('seeding refuses a malformed date and writes nothing', async () => {
    const { f, deps, runId } = await sellSetup([], [])
    const before = await snapshot(f, runId)
    const seed = { cashCents: 500_000, buckets: [{ shares: 10, buyPrice: '100.00', filledOn: '2026-02-30' }] }
    await expect(seedRun(runId, seed, deps)).rejects.toMatchObject(REFUSED)
    expect(await snapshot(f, runId)).toEqual(before)
  })
})
