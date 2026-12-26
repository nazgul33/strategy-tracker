import { describe, expect, test } from 'bun:test'
import { PoolChangedError, setMrRunPool } from '../src/domain/mr/pool-edit'
import { recalcMrRunState } from '../src/domain/mr/recompute'
import { withRunLock } from '../src/domain/run-lock'
import { deferred, tick } from './deferred'
import { cash, heldRun, poolOf, poolRows, setup } from './mr-pool-edit-fixture'

describe('setMrRunPool, the compare-and-set and the run lock', () => {
  test('two edits started from the same pool: the first applies, the second is refused pool-changed and writes nothing', async () => {
    const s = setup()
    const id = await heldRun(s)

    const results = await Promise.allSettled([setMrRunPool(id, 1_500_000, 1_000_000, s.deps), setMrRunPool(id, 1_200_000, 1_000_000, s.deps)])

    expect(results[0]).toEqual({ status: 'fulfilled', value: { deltaCents: 500_000 } })
    expect(results[1]!.status).toBe('rejected')
    const refusal = (results[1] as PromiseRejectedResult).reason
    expect(refusal).toBeInstanceOf(PoolChangedError)
    expect(refusal).toMatchObject({ kind: 'pool-changed', poolCents: 1_500_000 })
    expect(poolOf(s, id)).toBe(1_500_000)
    expect(await cash(s, id)).toBe(1_350_000)
    expect(poolRows(s, id).map((r) => r.amountCents)).toEqual([500_000])
    expect(s.edits).toEqual([{ runId: id, poolCents: 1_500_000 }])
    expect((await recalcMrRunState(id, s.deps)).deltaCents).toBe(0)
  })

  test('a second edit that starts from the new pool applies after the first', async () => {
    const s = setup()
    const id = await heldRun(s)

    await Promise.all([setMrRunPool(id, 1_500_000, 1_000_000, s.deps), setMrRunPool(id, 1_200_000, 1_500_000, s.deps)])

    expect(poolOf(s, id)).toBe(1_200_000)
    expect(await cash(s, id)).toBe(850_000 + (1_200_000 - 1_000_000))
    expect(poolRows(s, id).map((r) => r.amountCents)).toEqual([500_000, -300_000])
  })

  test('a pool that is not the one the edit started from is refused pool-changed, even when the new amount equals the stored pool', async () => {
    const s = setup()
    const id = await heldRun(s)
    const ledgerBefore = s.f._stores.ledger.length

    await expect(setMrRunPool(id, 1_000_000, 900_000, s.deps)).rejects.toMatchObject({ kind: 'pool-changed', poolCents: 1_000_000 })

    expect(s.edits).toEqual([])
    expect(s.f._stores.ledger.length).toBe(ledgerBefore)
    expect(poolOf(s, id)).toBe(1_000_000)
    expect(await cash(s, id)).toBe(850_000)
  })

  test('a closed run is refused run-closed before the pool is compared', async () => {
    const s = setup()
    const id = await heldRun(s)
    s.f._stores.runs.get(id)!.status = 'closed'

    await expect(setMrRunPool(id, 1_500_000, 123, s.deps)).rejects.toMatchObject({ kind: 'run-closed' })

    expect(s.edits).toEqual([])
    expect(poolOf(s, id)).toBe(1_000_000)
  })

  test('waits for a held run lock, then moves the cash', async () => {
    const s = setup()
    const id = await heldRun(s)
    const gate = deferred()
    const holder = withRunLock(id, () => gate.promise)
    let settled = false
    const writer = setMrRunPool(id, 1_500_000, 1_000_000, s.deps).finally(() => { settled = true })
    try {
      await tick()
      expect(settled).toBe(false)
      expect(poolOf(s, id)).toBe(1_000_000)
      expect(await cash(s, id)).toBe(850_000)
      expect(s.edits).toEqual([])
    } finally {
      gate.release()
    }
    await holder
    await writer
    expect(await cash(s, id)).toBe(1_350_000)
    expect(poolOf(s, id)).toBe(1_500_000)
  })
})
