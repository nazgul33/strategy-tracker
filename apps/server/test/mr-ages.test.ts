import { describe, expect, test } from 'bun:test'
import { emptyState, type ISODate } from '@st/core'
import { DEFAULT_MR_PARAMS, bucketAge } from '@st/strategies'
import { manualMrFill, type FillRow } from '../src/domain/mr/booking'
import { deleteMrFill, rebookMrFill, rebuildState, recalcMrRunState } from '../src/domain/mr/recompute'
import { runMorningPipeline, type DayDeps } from '../src/pipeline/day'
import { fakeRepos } from './booking-fakes'
import { TODAY, bookBuy, createRun, deps, getState } from './mr-rebooking-fixture'
import { makeFakes } from './http-fakes'
import { TODAY as HTTP_TODAY, mrWorld } from './run-split-answer-fixture'
import { serializeState } from '../src/domain/mr/state-json'

// The one age rule: the trading days after the buy date up to the day asked about; 2025-12-01 to 2026-01-15 is past 20.
const OLD: ISODate = '2025-12-01'

const fill = (over: Partial<FillRow> & { id: number }): FillRow =>
  ({ runId: 1, bucketIdx: 0, side: 'buy', ticker: 'SPY', shares: 10, price: 1_000_000n, fee: 0, filledOn: OLD, source: 'manual', ...over })

describe('a rebuild keeps force_sell', () => {
  test('rebuildState marks a bucket past 20 trading days force_sell with its trading-day age', () => {
    const s = rebuildState([fill({ id: 1 }), fill({ id: 2, bucketIdx: 1, filledOn: '2026-01-14' })], 1_000_000, TODAY, 2)
    expect(s.buckets[0]!.state).toBe('force_sell')
    expect(s.ages[0]).toBe(bucketAge(OLD, TODAY))
    expect(s.ages[0]).toBeGreaterThan(20)
    expect(s.buckets[1]!.state).toBe('held')
    expect(s.ages[1]).toBe(1)
  })

  test('the same bucket is held on the last day of age 20 and force_sell on the first day above it', () => {
    const buy = '2026-11-02'
    const day20 = '2026-12-01'
    const day21 = '2026-12-02'
    expect(bucketAge(buy, day20)).toBe(20)
    expect(bucketAge(buy, day21)).toBe(21)
    expect(rebuildState([fill({ id: 1, filledOn: buy })], 1_000_000, day20, 1).buckets[0]!.state).toBe('held')
    expect(rebuildState([fill({ id: 1, filledOn: buy })], 1_000_000, day21, 1).buckets[0]!.state).toBe('force_sell')
  })

  test('an edit, a delete and a recalculation leave an aged bucket force_sell', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 1_000_000, 3)
    await bookBuy(f, runId, { idx: 0, shares: 10, price: '10.00', filledOn: OLD })
    await bookBuy(f, runId, { idx: 1, shares: 5, price: '20.00', filledOn: '2026-01-14' })
    await bookBuy(f, runId, { idx: 2, shares: 1, price: '30.00', filledOn: '2026-01-14' })
    const [aged, other, third] = f._stores.fills
    await rebookMrFill(runId, { fillId: other!.id, shares: 6, priceStr: '20.00', feeCents: 0 }, deps(f))
    expect((await getState(f, runId)).buckets[0]!.state).toBe('force_sell')
    await deleteMrFill(runId, third!.id, deps(f))
    expect((await getState(f, runId)).buckets[0]!.state).toBe('force_sell')
    const recalced = (await recalcMrRunState(runId, deps(f))).state
    expect(recalced.buckets[0]!.state).toBe('force_sell')
    expect(recalced.ages[0]).toBe(bucketAge(OLD, TODAY))
    expect(aged!.bucketIdx).toBe(0)
  })
})

describe('a booking before 07:30 does not age a bucket one day early', () => {
  test('a buy booked on the morning of the next trading day is one day old', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 1_000_000, 3)
    const today: ISODate = '2026-11-06'
    await manualMrFill(runId, { side: 'buy', shares: 10, price: '10.00', filledOn: '2026-11-05' }, { ...deps(f), today })
    expect((await getState(f, runId)).ages[0]).toBe(1)
  })
})

describe('the morning derives the age', () => {
  async function planned(filledOn: ISODate, stored: number, today: ISODate, closeDate: ISODate) {
    const f = makeFakes()
    const st = emptyState(10)
    st.buckets[1] = { index: 1, state: 'held', shares: 10, buyPrice: 3402300n, buyFeeCents: 0, filledOn }
    st.ages[1] = stored
    st.cashCents = 1_000_000
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TSLA', name: 'T', poolCents: 1_000_000, costPpm: 30, initialRunState: st })
    const dayDeps: DayDeps = {
      today: () => today,
      fetchLastClose: async () => ({ date: closeDate, close: 3402300n }),
      crossCheck: async () => ({ agree: true }),
      send: async () => {},
      allowedChatIds: ['c1'],
      repos: f.repos,
      params: () => DEFAULT_MR_PARAMS,
      digestLang: 'en',
    }
    expect(await runMorningPipeline(dayDeps)).toBe('sent')
    return { f, state: await f.repos.bucketRepo.loadState(runId) }
  }

  test('a booking before the plan on the same day: one day old, still one after the plan', async () => {
    const { state } = await planned('2026-11-05', 1, '2026-11-06', '2026-11-05')
    expect(state.ages[1]).toBe(1)
  })

  test('a run that missed mornings (paused, failed) reads the trading-day age, not the stored age plus one', async () => {
    const { state } = await planned('2026-11-02', 1, '2026-11-12', '2026-11-11')
    expect(state.ages[1]).toBe(8)
  })

  test('a paused bucket is forced out on its 21st trading day since the buy, with a market sell', async () => {
    const day20 = await planned('2026-11-02', 2, '2026-12-01', '2026-11-30')
    expect(day20.state.ages[1]).toBe(20)
    expect(day20.state.buckets[1]!.state).toBe('held')
    const day21 = await planned('2026-11-02', 2, '2026-12-02', '2026-12-01')
    expect(day21.state.ages[1]).toBe(21)
    expect(day21.state.buckets[1]!.state).toBe('force_sell')
    expect(day21.f.orders.filter((o) => o.kind === 'market_sell').map((o) => o.bucketIdx)).toEqual([1])
  })
})

describe('the run detail derives the age on read', () => {
  test('a paused run with stale stored ages shows the trading-day ages and the forced exits of today, and stores nothing', async () => {
    const m = await mrWorld()
    m.f.runs[0]!.status = 'paused'
    const stored = serializeState(m.f.states.get(m.runId)!)
    const { status, body } = await m.call('GET', `/mr/runs/${m.runId}`)
    expect(status).toBe(200)
    expect(body.state.ages['0']).toBe(bucketAge('2026-11-02', HTTP_TODAY))
    expect(body.state.ages['2']).toBe(bucketAge('2026-11-04', HTTP_TODAY))
    expect(body.state.ages['0']).toBeGreaterThan(20)
    expect(body.state.buckets[0].state).toBe('force_sell')
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(stored)
  })
})
