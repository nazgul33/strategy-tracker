import { emptyState, type ISODate, type RunState } from '@st/core'
import { manualFill } from '../src/domain/booking'
import type { NewLedgerEntry } from '../src/domain/repo-types'
import { fakeRepos, silentNotifier } from './booking-fakes'

// The fakes of the pool-edit tests: a run with a pool of 1_000_000, one held bucket, and the pool-edit and ledger rows kept in memory.
export const TODAY: ISODate = '2026-11-15'
export const tick = () => new Promise<void>((r) => setTimeout(r, 5))
export const bigintSafe = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))

export function deferred() {
  let release!: () => void
  const promise = new Promise<void>((r) => { release = r })
  return { promise, release }
}

export function setup() {
  const f = fakeRepos()
  const edits: { runId: number; poolCents: number }[] = []
  const updatePool = async (id: number, p: number) => { const r = f._stores.runs.get(id); if (r) r.poolCents = p }
  const repos = {
    ...f.repos,
    runRepo: { ...f.repos.runRepo, updatePool },
    bucketRepo: {
      ...f.repos.bucketRepo,
      // atomic like the real transaction: the audit rows are written first, so a throw there leaves the pool and the state as they were
      async saveStateWithPool(id: number, state: RunState, p: number, entry: NewLedgerEntry) {
        await repos.poolEditRepo.insert({ runId: id, poolCents: p })
        await f.repos.ledgerRepo.insert(entry)
        await f.repos.bucketRepo.saveState(id, state)
        await updatePool(id, p)
      },
    },
    poolEditRepo: { async insert(e: { runId: number; poolCents: number }) { edits.push(e) } },
  }
  const deps = { repos, today: TODAY, notify: silentNotifier }
  return { f, repos, deps, edits }
}
export type S = ReturnType<typeof setup>

export async function newRun(s: S) {
  return s.repos.runRepo.create({
    strategyKey: 'mean-reversion', ticker: 'SPY', name: 'r', poolCents: 1_000_000, costPpm: 0,
    initialRunState: { buckets: emptyState(10).buckets, cashCents: 1_000_000, closed: [], ages: {} },
  })
}

// pool 1_000_000, one buy of 10 @ 150.00 with no fee: cash 850_000
export async function heldRun(s: S) {
  const id = await newRun(s)
  await manualFill(id, { side: 'buy', shares: 10, price: '150.00', fee: '0.00', filledOn: '2026-11-10' }, s.deps)
  return id
}

export const cash = async (s: S, id: number) => (await s.repos.bucketRepo.loadState(id)).cashCents
export const poolRows = (s: S, id: number) => s.f._stores.ledger.filter((l) => l.runId === id && l.kind === 'adjust' && JSON.parse(l.ref!).reason === 'pool-edit')
export const poolOf = (s: S, id: number) => s.f._stores.runs.get(id)!.poolCents

