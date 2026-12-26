import { describe, expect, spyOn, test } from 'bun:test'
import type { Run } from '@st/core'
import { computeOrders, DEFAULT_MR_PARAMS } from '@st/strategies'
import { seedMrRun } from '../src/domain/mr/booking'
import { setMrRunPool } from '../src/domain/mr/pool-edit'
import { rebuildState, recalcMrRunState } from '../src/domain/mr/recompute'
import { TODAY, bigintSafe, cash, heldRun, newRun, poolOf, poolRows, setup } from './mr-pool-edit-fixture'

describe('setMrRunPool', () => {
  test('raising the pool moves the cash by the difference and books one adjust row', async () => {
    const s = setup()
    const id = await heldRun(s)
    expect(await cash(s, id)).toBe(850_000)
    const before = await s.repos.bucketRepo.loadState(id)
    const ledgerBefore = s.f._stores.ledger.length

    const res = await setMrRunPool(id, 1_500_000, 1_000_000, s.deps)

    expect(res).toEqual({ deltaCents: 500_000 })
    expect(await cash(s, id)).toBe(1_350_000)
    const after = await s.repos.bucketRepo.loadState(id)
    expect(bigintSafe({ ...after, cashCents: 0 })).toBe(bigintSafe({ ...before, cashCents: 0 }))
    expect(after.buckets[0]).toMatchObject({ state: 'held', shares: 10, buyPrice: 1_500_000n })
    expect(s.f._stores.ledger.length).toBe(ledgerBefore + 1)
    const rows = poolRows(s, id)
    expect(rows.length).toBe(1)
    expect(rows[0]!.amountCents).toBe(500_000)
    expect(JSON.parse(rows[0]!.ref!)).toEqual({ bookedOn: TODAY, reason: 'pool-edit', poolCents: 1_500_000 })
    expect(s.edits).toEqual([{ runId: id, poolCents: 1_500_000 }])
    expect(poolOf(s, id)).toBe(1_500_000)
  })

  test('a recalc afterwards finds the books straight and books nothing', async () => {
    const s = setup()
    const id = await heldRun(s)
    await setMrRunPool(id, 1_500_000, 1_000_000, s.deps)
    const ledgerBefore = s.f._stores.ledger.length

    const res = await recalcMrRunState(id, s.deps)

    expect(res.deltaCents).toBe(0)
    expect(s.f._stores.ledger.length).toBe(ledgerBefore)
    expect(await cash(s, id)).toBe(1_350_000)
  })

  test('lowering the pool lowers the cash and books a negative adjust row', async () => {
    const s = setup()
    const id = await heldRun(s)

    const res = await setMrRunPool(id, 900_000, 1_000_000, s.deps)

    expect(res).toEqual({ deltaCents: -100_000 })
    expect(await cash(s, id)).toBe(750_000)
    expect(poolRows(s, id).map((r) => r.amountCents)).toEqual([-100_000])
    expect((await recalcMrRunState(id, s.deps)).deltaCents).toBe(0)
  })

  test('the same pool again saves no state and books no ledger row, but still records the edit', async () => {
    const s = setup()
    const id = await heldRun(s)
    const save = spyOn(s.repos.bucketRepo, 'saveState')
    const saveWithPool = spyOn(s.repos.bucketRepo, 'saveStateWithPool')
    const ledgerBefore = s.f._stores.ledger.length

    const res = await setMrRunPool(id, 1_000_000, 1_000_000, s.deps)

    expect(res).toEqual({ deltaCents: 0 })
    expect(save).not.toHaveBeenCalled()
    expect(saveWithPool).not.toHaveBeenCalled()
    expect(s.f._stores.ledger.length).toBe(ledgerBefore)
    expect(await cash(s, id)).toBe(850_000)
    expect(s.edits).toEqual([{ runId: id, poolCents: 1_000_000 }])
    save.mockRestore()
    saveWithPool.mockRestore()
  })

  test('a difference is written with one saveStateWithPool call carrying the new state and pool', async () => {
    const s = setup()
    const id = await heldRun(s)
    const saveWithPool = spyOn(s.repos.bucketRepo, 'saveStateWithPool')

    await setMrRunPool(id, 1_500_000, 1_000_000, s.deps)

    expect(saveWithPool).toHaveBeenCalledTimes(1)
    const [runId, state, pool] = saveWithPool.mock.calls[0]!
    expect([runId, state.cashCents, pool]).toEqual([id, 1_350_000, 1_500_000])
    saveWithPool.mockRestore()
  })

  test('the transaction fails: the pool and the cash stay, nothing is recorded, the error propagates, and a retry applies the difference once', async () => {
    const s = setup()
    const id = await heldRun(s)
    const working = s.repos.bucketRepo.saveStateWithPool
    const ledgerBefore = s.f._stores.ledger.length
    s.repos.bucketRepo.saveStateWithPool = async () => { throw new Error('db down') }

    await expect(setMrRunPool(id, 1_500_000, 1_000_000, s.deps)).rejects.toThrow('db down')

    expect(poolOf(s, id)).toBe(1_000_000)
    expect(await cash(s, id)).toBe(850_000)
    expect(s.edits).toEqual([])
    expect(s.f._stores.ledger.length).toBe(ledgerBefore)

    s.repos.bucketRepo.saveStateWithPool = working
    expect(await setMrRunPool(id, 1_500_000, 1_000_000, s.deps)).toEqual({ deltaCents: 500_000 })
    expect(poolOf(s, id)).toBe(1_500_000)
    expect(await cash(s, id)).toBe(1_350_000)
    expect(poolRows(s, id).map((r) => r.amountCents)).toEqual([500_000])
    expect(s.edits).toEqual([{ runId: id, poolCents: 1_500_000 }])
  })

  test('the pool-edit row fails inside the transaction: pool, cash and audit rows all stay as they were, and a retry applies the difference once', async () => {
    const s = setup()
    const id = await heldRun(s)
    const working = s.repos.poolEditRepo
    const ledgerBefore = s.f._stores.ledger.length
    s.repos.poolEditRepo = { async insert() { throw new Error('audit down') } }

    await expect(setMrRunPool(id, 1_500_000, 1_000_000, s.deps)).rejects.toThrow('audit down')

    expect(poolOf(s, id)).toBe(1_000_000)
    expect(await cash(s, id)).toBe(850_000)
    expect(s.f._stores.ledger.length).toBe(ledgerBefore)

    s.repos.poolEditRepo = working
    expect(await setMrRunPool(id, 1_500_000, 1_000_000, s.deps)).toEqual({ deltaCents: 500_000 })
    expect(poolOf(s, id)).toBe(1_500_000)
    expect(await cash(s, id)).toBe(1_350_000)
    expect(poolRows(s, id).map((r) => r.amountCents)).toEqual([500_000])
    expect(s.edits).toEqual([{ runId: id, poolCents: 1_500_000 }])
  })

  test('a seeded run keeps the difference it already had', async () => {
    const s = setup()
    const id = await newRun(s)
    await seedMrRun(id, { cashCents: 700_000, buckets: [{ shares: 10, buyPrice: '150.00', filledOn: '2026-11-10' }] }, s.deps)
    const drift = async () => {
      const run = s.f._stores.runs.get(id)!
      const fills = await s.repos.fillRepo.listForRun(id)
      return rebuildState(fills, run.poolCents, TODAY, 10).cashCents - (await cash(s, id))
    }
    expect(await cash(s, id)).toBe(700_000)
    expect(await drift()).toBe(150_000)

    await setMrRunPool(id, 1_500_000, 1_000_000, s.deps)

    expect(await cash(s, id)).toBe(1_200_000)
    expect(await drift()).toBe(150_000)
    expect((await recalcMrRunState(id, s.deps)).deltaCents).toBe(150_000)
  })

  test('an unknown run answers null and writes nothing', async () => {
    const s = setup()
    await heldRun(s)
    const ledgerBefore = s.f._stores.ledger.length

    expect(await setMrRunPool(999, 1_500_000, 1_000_000, s.deps)).toBeNull()

    expect(s.edits).toEqual([])
    expect(s.f._stores.ledger.length).toBe(ledgerBefore)
  })
  test('order sizing uses the pool and does not depend on the stored cash', async () => {
    const s = setup()
    const id = await heldRun(s)
    await setMrRunPool(id, 1_500_000, 1_000_000, s.deps)
    const row = s.f._stores.runs.get(id)!
    const run: Run = { id, name: row.name, ticker: row.ticker, strategyKey: 'mean-reversion', costPpm: row.costPpm, buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0, poolCents: row.poolCents, status: 'active' }
    const moved = await s.repos.bucketRepo.loadState(id)
    expect(moved.cashCents).toBe(1_350_000)

    const withMoved = computeOrders(run, moved, { lastClose: 1_500_000n }, DEFAULT_MR_PARAMS)
    const withOld = computeOrders(run, { ...moved, cashCents: 850_000 }, { lastClose: 1_500_000n }, DEFAULT_MR_PARAMS)

    expect(bigintSafe(withMoved)).toBe(bigintSafe(withOld))
    const buy = withMoved.orders.find((o) => o.kind === 'buy_loc')
    expect(buy).toEqual({ kind: 'buy_loc', bucketIndex: 1, limitPrice: 1_499_900n, shares: 10 })
    const oldPoolBuy = computeOrders({ ...run, poolCents: 1_000_000 }, moved, { lastClose: 1_500_000n }, DEFAULT_MR_PARAMS).orders.find((o) => o.kind === 'buy_loc')
    expect(oldPoolBuy).toMatchObject({ shares: 6 })
  })
})
