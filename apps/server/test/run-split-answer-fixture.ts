import { emptyState, type Bucket, type RunState } from '@st/core'
import { createApp } from '../src/http/app'
import type { HttpDeps } from '../src/http/app'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import type { SplitPrefill, SplitRunRef } from '../src/domain/run-split-answer'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

export const DAY = '2026-12-08'
export const TODAY = '2026-12-10'
/** When the answers of these tests are given, epoch seconds: 10:00 New York of TODAY. */
export const AT = Date.parse('2026-12-10T15:00:00Z') / 1000

const held = (index: number, filledOn: string): Bucket => ({ index, state: 'held', shares: 15, buyPrice: 1_000_000n, buyFeeCents: 0, filledOn })

// a SOXL run holding 45 shares (15 + 15 + 15 at 100.00) on a calendar 1-for-10 of DAY, held from that day; the last close is 5.00 in the old terms,
// so the pre-fill is 4 shares and half a share at 50.00: 25.00 in lieu
export const BEFORE_SHARES = 45
export const PREFILL = { sharesBefore: 45, close: { price: '50000', terms: 'old' }, sharesAfter: 4, cashInLieuCents: 2500 } satisfies SplitPrefill

function seedWorld(f: ReturnType<typeof makeFakes>) {
  f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
  f.cal.seed([{ ticker: 'SOXL', effectiveOn: DAY, numerator: 1, denominator: 10 }])
  f.priceHistory.push({ ticker: 'SOXL', tradeDate: '2026-12-07', close: 50_000n })
}

export async function world(deps: Partial<HttpDeps> = {}) {
  const f = makeFakes()
  const app = createApp({ ...makeDeps(f), today: () => TODAY, ...deps })
  const auth = await loginAs(app)
  seedWorld(f)
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: { ...json, ...auth }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
  return { f, app, auth, call }
}
export type World = Awaited<ReturnType<typeof world>>

export async function mrWorld(deps: Partial<HttpDeps> = {}, over: Partial<RunState> = {}) {
  const w = await world(deps)
  const runId = await createRun(w.app, w.auth, { name: 'mr', ticker: 'SOXL', costPpm: 0, poolCents: 1_000_000 })
  const state = emptyState(10)
  for (const [i, day] of ['2026-11-02', '2026-11-03', '2026-11-04'].entries()) {
    state.buckets[i] = held(i, day)
    state.ages[i] = 3
    await w.f.repos.fillRepo.insert({ runId, bucketIdx: i, side: 'buy', ticker: 'SOXL', shares: 15, price: 1_000_000n, fee: 0, filledOn: day, source: 'manual' })
  }
  w.f.states.set(runId, { ...state, cashCents: 100_000, ...over })
  const ref: SplitRunRef = { id: runId, strategy: 'mr', ticker: 'SOXL', status: 'active', pauseCause: null, createdAt: w.f.runs[0]!.createdAt }
  return { ...w, runId, ref, ledger: () => w.f.ledger.filter((l) => l.runId === runId && l.kind === 'split') }
}

export async function vrWorld(deps: Partial<HttpDeps> = {}, shares = BEFORE_SHARES) {
  const w = await world(deps)
  const created = await w.call('POST', '/vr/runs', { name: 'vr', ticker: 'SOXL', cashCents: 1_000_000 })
  const runId = created.body.id as number
  if (shares > 0) await w.f.repos.vrFillRepo.insert({ runId, side: 'buy', shares, price: 1_000_000n, fee: 0, filledOn: '2026-11-02', source: 'manual' })
  const run = w.f.vr.runs.find((r) => r.id === runId)!
  const ref: SplitRunRef = { id: runId, strategy: 'vr', ticker: 'SOXL', status: 'active', pauseCause: null, createdAt: run.createdAt }
  return { ...w, runId, ref }
}
