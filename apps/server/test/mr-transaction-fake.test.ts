import { describe, test, expect } from 'bun:test'
import { fakeRepos } from './booking-fakes'

async function seeded() {
  const f = fakeRepos()
  const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TX', name: 'tx', poolCents: 1_000_000, costPpm: 10 })
  await f.repos.fillRepo.insert({ runId, bucketIdx: 0, side: 'buy', ticker: 'TX', shares: 10, price: 1_000_000n, fee: 5, filledOn: '2026-11-10', source: 'manual' })
  await f.repos.ledgerRepo.insert({ runId, kind: 'buy', amountCents: -10_005, ref: null })
  await f.repos.orderRepo.insertMany([{ runId, tradeDate: '2026-11-11', kind: 'sell_loc', bucketIdx: 0, limitPrice: 1_100_000n, shares: 10, status: 'open' }])
  const pendingId = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'TX', shares: 1, price: 900_000n, fee: null, filledOn: '2026-11-10', status: 'pending' })
  return { ...f, runId, pendingId }
}

const tablesOf = (f: Awaited<ReturnType<typeof seeded>>) => structuredClone({
  runs: [...f._stores.runs.entries()], fills: f._stores.fills, ledger: f._stores.ledger, orders: f._stores.orders, pending: f._stores.pending,
  decisions: f._stores.records.decisions, answers: f._stores.runSplits.answers,
})

describe('the fakes: inTransaction', () => {
  test('the fakes\' inTransaction restores every table when fn throws', async () => {
    const f = await seeded()
    const before = tablesOf(f)
    const ids = { fills: f._stores.fills, orders: f._stores.orders }
    await expect(f.inTransaction(async (r) => {
      await r.fillRepo.insert({ runId: f.runId, bucketIdx: 1, side: 'buy', ticker: 'TX', shares: 5, price: 900_000n, fee: 3, filledOn: '2026-11-10', source: 'manual' })
      await r.fillRepo.update!(f.runId, 1, { shares: 99 })
      await r.ledgerRepo.insert({ runId: f.runId, kind: 'adjust', amountCents: 7, ref: null })
      await r.orderRepo.setStatus(1, 'cancelled', 'other')
      await r.pendingRepo.decide(f.pendingId, 'confirmed')
      await r.runRepo.updateStatus(f.runId, 'closed')
      throw new Error('refused')
    })).rejects.toThrow('refused')
    expect(tablesOf(f)).toEqual(before)
    // the tables are restored in place: what a test or a closure holds is still the live table
    expect(f._stores.fills).toBe(ids.fills)
    expect(f._stores.orders).toBe(ids.orders)
    expect((await f.repos.fillRepo.listForRun(f.runId)).map((x) => x.shares)).toEqual([10])
  })

  test('commits when fn resolves', async () => {
    const f = await seeded()
    const out = await f.inTransaction(async (r) => {
      await r.ledgerRepo.insert({ runId: f.runId, kind: 'adjust', amountCents: 7, ref: null })
      await r.orderRepo.setStatus(1, 'cancelled', 'other')
      await r.pendingRepo.decide(f.pendingId, 'rejected')
      return 'done'
    })
    expect(out).toBe('done')
    expect(f._stores.ledger.map((l) => l.kind)).toEqual(['buy', 'adjust'])
    expect(f._stores.orders[0]!.status).toBe('cancelled')
    expect(f._stores.pending[0]!.status).toBe('rejected')
  })
})
