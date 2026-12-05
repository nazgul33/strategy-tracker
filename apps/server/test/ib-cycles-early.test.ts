import { describe, expect, test } from 'bun:test'
import { endsOnAssumption, ensureCycle } from '../src/domain/ib/cycles'
import { planView } from '../src/domain/ib/view'
import { assumedForPlan } from '../src/domain/ib/assumed-views'
import { assumption } from '../src/domain/ib/assumed'
import { A_DAY, A_NEXT, A_TICKER, assumedRun, latestCycle, order } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

/** Cycle 1 holds 10 shares bought at $30.00 on its first day; the orders of 12-07 sell them all at $34.00 and a candle of that day reached it. */
async function wholeHolding(reached = true) {
  const f = makeFakes()
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 10, 300_000n, '2026-12-01')
  await k.sentAt(A_DAY, '04:30', [order('sell', 'limit', 'take-profit', 340_000n, 10)])
  if (reached) k.candle(A_DAY, '10:00', 'regular', 341_000n)
  const get = async () => (await f.repos.ibRunRepo.get(runId))!
  return { f, runId, ...k, get }
}

describe('a cycle that would end on the early take-profit', () => {
  test('endsOnAssumption: an early fill dated before the end morning is an assumed fill', async () => {
    const s = await wholeHolding()
    // The order day is the day itself: nothing is open and nothing is not counted yet, so only the early fill can say it.
    const p = await s.partsAt(A_DAY)
    const a = assumption(p, latestCycle(p))
    expect(a).toMatchObject({ days: [], notCountedYet: null, early: [{ date: A_DAY, why: 'assumed' }] })
    expect(endsOnAssumption(p, latestCycle(p), A_NEXT)).toBe(true)
    expect(endsOnAssumption(p, latestCycle(p), A_DAY)).toBe(false)
  })

  test('without a candle that reached the price nothing rests on an assumption', async () => {
    const s = await wholeHolding(false)
    const p = await s.partsAt(A_DAY)
    expect(endsOnAssumption(p, latestCycle(p), A_NEXT)).toBe(false)
  })

  test('an early day that does not fit, or is booked, is no assumption', async () => {
    const s = await wholeHolding()
    await s.fill('sell', 10, 341_000n, A_DAY, 'take-profit')
    const p = await s.partsAt(A_DAY)
    expect(assumption(p, latestCycle(p)).early).toMatchObject([{ why: 'booked', fill: null }])
    expect(endsOnAssumption(p, latestCycle(p), A_NEXT)).toBe(false)
  })

  test('the next morning\'s plan is unsettled and no cycle opens; on the day itself the cycle is not ended', async () => {
    const s = await wholeHolding()
    const same = await ensureCycle(await s.get(), s.f.repos, A_DAY)
    expect(same.morning.kind).not.toBe('cycle-ended')
    expect(same.morning.books.shares).toBe(10)
    const r = await ensureCycle(await s.get(), s.f.repos, A_NEXT)
    expect(r.waiting).toBe(true)
    expect(r.cycle.seq).toBe(1)
    expect(r.morning).toMatchObject({ kind: 'cycle-ended', date: A_NEXT, books: { shares: 0 } })
    expect(s.f.ib.cycles).toHaveLength(1)
    const plan = planView({
      run: await s.get(), cycle: r.cycle, morning: r.morning, storedRef: null, date: A_NEXT, waiting: r.waiting, assumedSplits: [],
      ...assumedForPlan(assumption(r.parts, r.cycle), A_NEXT), expectedSplit: null,
      splitBlock: null, splitMismatches: [],
    })
    expect(plan).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended', orders: [] })
  })
})
