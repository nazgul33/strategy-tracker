import { describe, expect, test } from 'bun:test'
import { assumedForPlan } from '../src/domain/ib/assumed-views'
import { ensureCycle } from '../src/domain/ib/cycles'
import { readDay } from '../src/domain/ib/plan-input'
import { planFor, planView } from '../src/domain/ib/view'
import { assumedSplitViews, splitMismatchViews } from '../src/domain/ib/split-views'
import { A_DAY, A_NEXT, DAY_ORDERS, NO_ASSUMED, assumedSetup } from './ib-assumed-fixture'

type Setup = Awaited<ReturnType<typeof assumedSetup>>

/** Monday is assumed: its close fills the main buy and leaves the take-profit sell uncertain, so the order day of Tuesday has assumed days. */
async function monday(): Promise<Setup> {
  const s = await assumedSetup()
  await s.fill('buy', 100, 315_000n, '2026-12-01')
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 318_000n)
  return s
}

async function readOf(s: Setup) {
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  return { run, ...(await ensureCycle(run, s.f.repos, A_NEXT)) }
}

const site = { storedRef: null, date: A_NEXT, expectedSplit: null, splitBlock: null, lastCloseStands: true as const }

describe('planFor', () => {
  test('with assumed null it equals planView with empty assumptions and the site\'s split mismatches', async () => {
    const s = await monday()
    const { parts, cycle, morning } = await readOf(s)
    const plan = planFor(parts, cycle, morning, { ...site, assumed: null })
    expect(plan).toEqual(planView({ run: parts.run, cycle, morning, ...site, ...NO_ASSUMED, splitMismatches: splitMismatchViews(parts, cycle) }))
    expect(plan.assumedDays).toEqual([])
    expect(plan.assumedSplits).toEqual([])
    expect(plan.notCountedYet).toBeNull()
    expect(plan.early).toEqual([])
  })

  test('with assumed days cut at a date it equals planView with assumedForPlan of that cut', async () => {
    // Monday's close fills nothing: its day is not open, so it is listed only as the trading day before the cut.
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 330_000n, 318_000n)
    const { parts, cycle, morning, days } = await readDay(s.f.repos, (await s.f.repos.ibRunRepo.get(s.runId))!, A_NEXT)
    const planAt = (on: string) => planFor(parts, cycle, morning, { ...site, assumed: { days, on } })
    const viewAt = (on: string) => planView({
      run: parts.run, cycle, morning, ...site, ...assumedForPlan(days, on), assumedSplits: assumedSplitViews(parts, cycle), splitMismatches: splitMismatchViews(parts, cycle),
    })
    expect(planAt(A_NEXT)).toEqual(viewAt(A_NEXT))
    expect(planAt('2026-12-09')).toEqual(viewAt('2026-12-09'))
    expect(planAt(A_NEXT).assumedDays.map((d) => d.date)).toEqual([A_DAY])
    expect(planAt('2026-12-09').assumedDays).toEqual([])
  })

  test('its run overrides the parts\' run, and the parts\' run stands without one', async () => {
    const s = await monday()
    const { parts, cycle, morning } = await readOf(s)
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    const paused = { ...parts, run: { ...parts.run, status: 'paused' as const } }
    expect(planFor(paused, cycle, morning, { ...site, assumed: null }).blocked).toBe('paused')
    expect(planFor(paused, cycle, morning, { ...site, run: { ...paused.run, status: 'active' }, assumed: null }).blocked).toBeNull()
    expect(planFor(parts, cycle, morning, { ...site, run: { ...parts.run, status: 'paused' }, assumed: null }).blocked).toBe('paused')
  })
})

describe('readDay', () => {
  test('answers the ensured cycle, its assumption and the expected split of the day', async () => {
    const s = await monday()
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const read = await readDay(s.f.repos, run, A_NEXT)
    const ensured = await ensureCycle(run, s.f.repos, A_NEXT)
    expect(read.cycle.id).toBe(ensured.cycle.id)
    expect(read.morning).toEqual(ensured.morning)
    expect(read.waiting).toBe(false)
    expect(read.expectedSplit).toBeNull()
    expect(read.days.days.map((d) => d.date)).toEqual([A_DAY])
  })
})
