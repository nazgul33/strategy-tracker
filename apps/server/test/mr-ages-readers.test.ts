import { describe, expect, test } from 'bun:test'
import { applyBuyFill, emptyState, parseUsd, type ISODate } from '@st/core'
import { manualFill, type FillBookingDeps } from '../src/domain/booking'
import { createApp } from '../src/http/app'
import { NO_SNAPSHOT, fakeRepos, silentNotifier } from './booking-fakes'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'
import { activeRun, makeCapture } from './wire-capture-fakes'

// The readers that judge held or force_sell read the stored state aged to today, as the run page does. A bucket bought on
// DUE is past 20 trading days on TODAY, so the morning (which has not run yet) would mark it force_sell.
const DUE: ISODate = '2026-10-01'
const TODAY: ISODate = '2026-11-10'

describe('a bucket that is due today, before any morning ran', () => {
  test('/status shows it as force sell', async () => {
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], today: TODAY })
    h.stateFor(1).buckets[0] = { index: 0, state: 'held', shares: 10, buyPrice: parseUsd('100.00'), buyFeeCents: 0, filledOn: DUE }
    h.stateFor(1).buckets[1] = { index: 1, state: 'held', shares: 5, buyPrice: parseUsd('100.00'), buyFeeCents: 0, filledOn: '2026-11-09' }
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toContain('Bucket 1: FORCE SELL 10 sh @ $100.00')
    expect(h.sent[0]!.text).toContain('Bucket 2: held 5 sh @ $100.00')
    expect(h.stateFor(1).buckets[0]!.state).toBe('held')
  })

  test('the pending list does not offer it for a merge, but still lists it as held', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, {
      name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 100000,
      seed: { cashCents: 50000, buckets: [{ shares: 10, buyPrice: '100.0000', filledOn: DUE }, { shares: 10, buyPrice: '88.0000', filledOn: '2026-11-09' }] },
    })
    // the seed route stores the bucket held: no morning has aged it
    expect(f.states.get(id)!.buckets[0]!.state).toBe('held')
    await f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 1, price: 965000n, fee: null, filledOn: TODAY, status: 'pending', ...NO_SNAPSHOT })
    const rows = await (await app.request('/api/pending', { headers: auth })).json()
    const indexAndShares = (buckets: Array<{ index: number; shares: number }>) => buckets.map(({ index, shares }) => ({ index, shares }))
    expect(indexAndShares(rows[0].heldBuckets)).toEqual([{ index: 0, shares: 10 }, { index: 1, shares: 10 }])
    expect(indexAndShares(rows[0].mergeableBuckets)).toEqual([{ index: 1, shares: 10 }])
  })

  async function booking() {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
    let s = emptyState(10)
    s = applyBuyFill(s, 0, 10, parseUsd('50.00'), 0, DUE)
    s.cashCents = 1_000_000
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'due', poolCents: 10_000_000, costPpm: 0, initialRunState: { buckets: s.buckets, cashCents: s.cashCents, closed: s.closed, ages: s.ages } })
    return { f, deps, runId }
  }

  test('booking a buy does not merge into it by date, and refuses a chosen merge', async () => {
    const { f, deps, runId } = await booking()
    await manualFill(runId, { side: 'buy', shares: 5, price: '50.00', filledOn: DUE }, deps)
    const state = await f.repos.bucketRepo.loadState(runId)
    expect(state.buckets[0]!.shares).toBe(10)
    expect(state.buckets[1]).toMatchObject({ state: 'held', shares: 5, filledOn: DUE })
  })

  test('a chosen merge into it is bucket-not-mergeable and writes nothing', async () => {
    const { f, deps, runId } = await booking()
    await expect(manualFill(runId, { side: 'buy', shares: 5, price: '50.00', filledOn: TODAY, bucketIdx: 0 }, deps)).rejects.toMatchObject({ kind: 'bucket-not-mergeable' })
    expect(f._stores.fills).toEqual([])
    expect((await f.repos.bucketRepo.loadState(runId)).buckets[0]!.shares).toBe(10)
  })
})
