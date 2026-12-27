import { describe, test, expect } from 'bun:test'
import { emptyState, applyBuyFill, type ISODate, type RunState } from '@st/core'
import { parseUsd } from '@st/core/money'
import { manualMrFill, type FillBookingDeps } from '../src/domain/mr/booking'
import { fakeRepos, silentNotifier } from './booking-fakes'

const OLD: ISODate = '2026-11-20'
const T: ISODate = '2026-11-24'
const TODAY: ISODate = '2026-11-25'

async function setup(held: Array<[number, number, ISODate]> = [], tweak?: (s: RunState) => void) {
  const f = fakeRepos()
  const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
  let s = emptyState(10)
  for (const [idx, shares, on] of held) s = applyBuyFill(s, idx, shares, parseUsd('50.00'), 0, on)
  tweak?.(s)
  const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'buy-bucket', poolCents: 10_000_000, costPpm: 0, initialRunState: { buckets: s.buckets, cashCents: s.cashCents, closed: s.closed, ages: s.ages } })
  const buy = (bucketIdx: number | null | undefined, shares = 5, filledOn: ISODate = T) =>
    manualMrFill(runId, { side: 'buy', shares, price: '50.00', filledOn, ...(bucketIdx === undefined ? {} : { bucketIdx }) }, deps)
  const state = () => f.repos.bucketRepo.loadState(runId)
  return { f, deps, runId, buy, state }
}

describe('a manual buy into a chosen bucket', () => {
  test('a buy into a chosen empty bucket starts it', async () => {
    const s = await setup()
    await s.buy(2)
    expect(s.f._stores.fills).toHaveLength(1)
    expect(s.f._stores.fills[0]).toMatchObject({ bucketIdx: 2, side: 'buy', shares: 5, filledOn: T })
    const st = await s.state()
    expect(st.buckets[2]).toMatchObject({ state: 'held', shares: 5, filledOn: T })
    expect(st.buckets[0]!.state).toBe('empty')
    expect(st.ages[2]).toBe(1)
    expect(st.cashCents).toBe(emptyState(10).cashCents - 25_000)
    expect(s.f._stores.ledger).toHaveLength(1)
  })

  test('a buy into a chosen held bucket merges', async () => {
    const s = await setup([[2, 10, OLD]], (st) => { st.ages[2] = 3 })
    await s.buy(2)
    const st = await s.state()
    expect(st.buckets[2]).toMatchObject({ state: 'held', shares: 15, filledOn: OLD })
    expect(st.ages[2]).toBe(3)
    expect(s.f._stores.fills[0]).toMatchObject({ bucketIdx: 2, shares: 5 })
  })

  test('a buy into a chosen bucket past the last one is bucket-not-found', async () => {
    const s = await setup()
    await expect(s.buy(10)).rejects.toMatchObject({ kind: 'bucket-not-found' })
    expect(s.f._stores.fills).toEqual([])
  })
})
