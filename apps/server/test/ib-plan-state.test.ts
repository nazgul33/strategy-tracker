import { describe, expect, test } from 'bun:test'
import { logRow, planDto } from '../src/domain/ib/day-log'
import { partsOfPlan } from '../src/domain/ib/day-plan'
import { planOfState } from '../src/domain/ib/plan-state'
import { loadIbDetail } from '../src/domain/ib/runs'
import { A_DAY, A_NEXT, A_TICKER, assumedSetup, order } from './ib-assumed-fixture'
import { seedRef } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const AT = 1_796_700_000

/** Tuesday's plan with Monday assumed and a 2-for-1 of Monday not answered yet, and its reference row. */
async function planned() {
  const s = await assumedSetup()
  await s.fill('buy', 100, 315_000n, '2026-12-01')
  await s.sent(A_DAY, [order('buy', 'loc', 'main', 157_000n, 24), order('sell', 'limit', 'take-profit', 181_000n, 150)])
  await s.close(A_DAY, 155_100n, 159_000n)
  await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: A_DAY, numerator: 2, denominator: 1 }, [])
  await seedRef(s.f, A_NEXT, 155_100n, A_TICKER)
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  const { plan } = await loadIbDetail(run, { repos: s.f.repos, now: nyNow(A_NEXT, '10:00') })
  const ref = (await s.f.repos.ibRefPriceRepo.get(A_TICKER, A_NEXT))!
  return { plan, ref }
}

describe('planOfState', () => {
  test('a stored state reads back as the plan it was written from', async () => {
    const { plan, ref } = await planned()
    expect([plan.blocked, plan.assumedDays.length, plan.assumedSplits.length]).toEqual([null, 1, 1])
    const [, close] = partsOfPlan({ runId: 1, cycleSeq: 1, plan, ref, at: AT })
    const back = planOfState(close!.stateJson, plan.orders, close!.explainJson)!
    expect(planDto({ ...back, closePendingDay: null })).toEqual(planDto({ ...plan, closePendingDay: null, assumedDays: plan.assumedDays.map((d) => ({ ...d, book: [] })) }))
    expect(back.avg).toBe(plan.avg!)
    expect(back.assumedDays[0]!.rows[0]!.price).toBe(plan.assumedDays[0]!.rows[0]!.price)
  })

  test('a state from before the newer fields were kept reads with their neutral values', async () => {
    const { plan } = await planned()
    const { early: _e, splitMismatches: _m, takeProfitBooked: _t, reverseOnPrice: _r, ...older } = JSON.parse(logRow('morning', 1, 1, plan).stateJson)
    expect(planOfState(JSON.stringify(older), [], '[]')).toMatchObject({ early: [], splitMismatches: [], takeProfitBooked: false, reverseOnPrice: false })
  })

  test('a text that is no state answers null', () => {
    for (const s of ['', 'x', 'null', '[]', '{"kind":1}', '{"cycleSeq":1}']) expect(planOfState(s, [], '[]')).toBeNull()
  })

  test('a state whose price or explanation cannot be read answers null', async () => {
    const { plan } = await planned()
    const state = JSON.parse(logRow('morning', 1, 1, plan).stateJson)
    expect(planOfState(JSON.stringify({ ...state, starPrice: 'x' }), [], '[]')).toBeNull()
    expect(planOfState(JSON.stringify(state), [], 'x')).toBeNull()
  })
})
