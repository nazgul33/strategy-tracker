import { describe, test, expect } from 'bun:test'
import { emptyState, type RunState } from '@st/core'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import type { DayDeps } from '../src/pipeline/day'
import { runMorningPipeline } from '../src/pipeline/day'
import { recalcRunState } from '../src/domain/recompute'
import { withRunLock } from '../src/domain/run-lock'
import type { NewOrder } from '../src/domain/repo-types'
import { makeRepos } from './day-fakes'

describe('day pipeline run lock', () => {
  async function setup() {
    const f = makeRepos()
    const st = emptyState(10)
    st.buckets[1] = { index: 1, state: 'held', shares: 10, buyPrice: 3402300n, buyFeeCents: 0, filledOn: '2026-11-03' }
    st.ages[1] = 2
    st.cashCents = 1000000
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TSLA', name: 'T', poolCents: 1000000, costPpm: 30, initialRunState: st })
    const deps: DayDeps = {
      today: () => '2026-11-06',
      fetchLastClose: async () => ({ date: '2026-11-05', close: 3402300n }),
      crossCheck: async () => ({ agree: true }),
      send: async () => {},
      allowedChatIds: ['c1'],
      repos: f.repos,
      params: () => DEFAULT_MR_PARAMS,
      digestLang: 'en',
    }
    return { f, runId, deps }
  }
  // The locks and the fakes are promise chains: a macrotask turn lets every queued step that can run, run.
  const tick = () => new Promise<void>((r) => setImmediate(r))
  const deferred = () => {
    let resolve!: () => void
    const promise = new Promise<void>((r) => { resolve = r })
    return { promise, resolve }
  }

  test('morning span waits for a held run lock', async () => {
    const { f, runId, deps } = await setup()
    const gate = deferred()
    const holder = withRunLock(runId, () => gate.promise)
    let settled = false
    const morning = runMorningPipeline(deps).finally(() => { settled = true })
    try {
      await tick()
      expect(settled).toBe(false)
      expect(f.orders.length).toBe(0)
      expect((await f.repos.bucketRepo.loadState(runId)).ages[1]).toBe(2)
    } finally {
      gate.resolve()
    }
    await holder
    expect(await morning).toBe('sent')
    expect(f.orders.length).toBeGreaterThan(0)
    expect((await f.repos.bucketRepo.loadState(runId)).ages[1]).toBe(3)
  })

  // The morning has read its run list and fetched the close, and waits for the run lock the test holds; `edit` then changes the stored run.
  async function editWhileWaiting(edit: (f: Awaited<ReturnType<typeof setup>>['f'], runId: number) => void) {
    const { f, runId, deps } = await setup()
    const sent: string[] = []
    deps.send = async (_chatId, text) => { sent.push(text) }
    const gate = deferred()
    const holder = withRunLock(runId, () => gate.promise)
    let settled = false
    const morning = runMorningPipeline(deps).finally(() => { settled = true })
    await tick()
    expect(settled).toBe(false)
    expect(f.orders.length).toBe(0)
    edit(f, runId)
    gate.resolve()
    await holder
    const result = await morning
    return { f, runId, sent, result }
  }
  const replaceRun = (f: Awaited<ReturnType<typeof setup>>['f'], runId: number, patch: object) => {
    const i = f.runs.findIndex((r) => r.id === runId)
    f.runs[i] = { ...f.runs[i]!, ...patch } // a fresh row, as the database gives
  }

  test('the plan is sized from the pool as it is under the lock: a pool edited while the morning waited for the lock', async () => {
    const { f, runId, result } = await editWhileWaiting((fk, id) => replaceRun(fk, id, { poolCents: 5000000 }))

    expect(result).toBe('sent')
    // a bucket of 5_000_000 / 10 cents buys 14 shares at 340.23; the stale pool of 1_000_000 would have bought 2
    expect(f.orders.find((o) => o.runId === runId && o.kind === 'buy_loc')?.shares).toBe(14)
  })

  for (const status of ['closed', 'paused'] as const) {
    test(`a run ${status} while the morning waited for the lock is not planned: no orders, no state change, no message`, async () => {
      const { f, runId, sent } = await editWhileWaiting((fk, id) => replaceRun(fk, id, { status }))

      expect(f.orders.length).toBe(0)
      expect((await f.repos.bucketRepo.loadState(runId)).ages[1]).toBe(2)
      expect(sent).toEqual([])
      expect(f.notifications.length).toBe(0)
    })
  }

  test('a recalc cannot interleave with the morning load→save span', async () => {
    const { f, runId, deps } = await setup()
    const log: string[] = []
    const gate = deferred()
    const entered = deferred()
    const { bucketRepo, orderRepo } = f.repos
    const loadState = bucketRepo.loadState.bind(bucketRepo)
    const saveState = bucketRepo.saveState.bind(bucketRepo)
    const insertMany = orderRepo.insertMany.bind(orderRepo)
    bucketRepo.loadState = async (id: number) => { log.push('load'); return loadState(id) }
    bucketRepo.saveState = async (id: number, s: RunState) => { log.push('save'); await saveState(id, s) }
    orderRepo.insertMany = async (rows: NewOrder[]) => { entered.resolve(); await gate.promise; await insertMany(rows) }

    const morning = runMorningPipeline(deps)
    let recalc: Promise<unknown> | undefined
    try {
      await entered.promise
      recalc = recalcRunState(runId, { repos: f.repos, today: '2026-11-06' })
      await tick()
      // the morning span holds the lock between its load and its save
      expect(log).toEqual(['load'])
    } finally {
      gate.resolve()
    }
    await Promise.all([morning, recalc])
    expect(log).toEqual(['load', 'save', 'load', 'save'])
  })
})
