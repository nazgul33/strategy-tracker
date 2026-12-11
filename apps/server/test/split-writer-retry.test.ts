import { describe, expect, test } from 'bun:test'
import type { Db } from '../src/db/db-type'
import { getPriceSplitRepos } from '../src/db/repos-price-splits'
import { deadlockBackoffMs } from '../src/db/retry-deadlocks'

const deadlock = () => Object.assign(new Error('Deadlock found when trying to get lock'), { errno: 1213 })

// A group with no member writes nothing, so a transaction with nothing in it is enough to see the writer's retry. The concurrent test of
// `db-price-splits.test.ts` reaches the retry only when the database happens to deadlock, so the retry itself is pinned here.
function fakeDb(throwing: Error[]) {
  const state = { transactions: 0 }
  const db = {
    transaction: async (run: (tx: object) => Promise<unknown>) => {
      state.transactions++
      const e = throwing.shift()
      if (e !== undefined) throw e
      return run({})
    },
  } as unknown as Db
  return { db, state }
}

describe('the split writer retries a deadlock', () => {
  const setup = (throwing: Error[]) => {
    const slept: number[] = []
    const f = fakeDb(throwing)
    const { priceSplitRepo } = getPriceSplitRepos(f.db, { sleep: async (ms) => { slept.push(ms) }, random: () => 0.5 })
    return { ...f, slept, repo: priceSplitRepo }
  }

  test('one deadlock: the transaction runs again after the first backoff and the write answers', async () => {
    const t = setup([deadlock()])
    expect(await t.repo.recordGroup('aaa', [], [], '2026-12-01')).toEqual([])
    expect(t.state.transactions).toBe(2)
    expect(t.slept).toEqual([deadlockBackoffMs(1, () => 0.5)])
  })

  test('a deadlock wrapped by the driver (on `.cause`) is retried too', async () => {
    const t = setup([Object.assign(new Error('Failed query'), { cause: deadlock() })])
    expect(await t.repo.recordGroup('aaa', [], [], '2026-12-01')).toEqual([])
    expect(t.state.transactions).toBe(2)
  })

  test('another error is not retried', async () => {
    const t = setup([new Error('boom')])
    await expect(t.repo.recordGroup('aaa', [], [], '2026-12-01')).rejects.toThrow('boom')
    expect(t.state.transactions).toBe(1)
    expect(t.slept).toEqual([])
  })

  test('five deadlocks in a row give up with the fifth error, after four sleeps', async () => {
    const t = setup([1, 2, 3, 4, 5].map(() => deadlock()))
    await expect(t.repo.recordGroup('aaa', [], [], '2026-12-01')).rejects.toThrow('Deadlock')
    expect(t.state.transactions).toBe(5)
    expect(t.slept).toHaveLength(4)
  })
})
