import { describe, expect, test } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { loadIbParts } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import type { NyNow } from '../src/domain/ib/order-day'
import { logIbPlan, resendIfChanged } from '../src/domain/ib/resend'
import { loadIbDetail } from '../src/domain/ib/runs'
import { planView } from '../src/domain/ib/view'
import { makeFakes } from './http-fakes'
import { NO_ASSUMED } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibRunInput, seedCloses } from './ib-day-fixture'

const TUE_10H: NyNow = { today: IB_TODAY, time: '10:00' }
const EXPECTED = { entryId: 1, effectiveOn: IB_TODAY, numerator: 2, denominator: 1, ratioText: '2 : 1' }

/** A run on TQQQ since Monday 2026-12-07 with Tuesday's reference price stored, read on Tuesday at 10:00, and the calendar listing a 2-for-1 split for Tuesday. */
async function setup(o: { listed?: boolean } = {}) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
  await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
  if (o.listed !== false) f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
  const deps = { repos: f.repos, now: TUE_10H }
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  return { f, runId, deps, run }
}

describe('planView with an expected split', () => {
  async function inputs(o: { status?: 'paused' } = {}) {
    const s = await setup({ listed: false })
    if (o.status) await s.f.repos.ibRunRepo.updateStatus(s.runId, o.status, null)
    const run = await s.run()
    const read = await ensureCycle(run, s.f.repos, IB_TODAY)
    return { run, cycle: read.cycle, morning: read.morning, storedRef: await s.f.repos.ibRefPriceRepo.get('TQQQ', IB_TODAY), date: IB_TODAY, ...NO_ASSUMED }
  }

  test('an active run is blocked, with no orders, whatever its closes say; with none expected it plans as usual', async () => {
    const input = await inputs()
    expect(planView(input)).toMatchObject({ blocked: null, expectedSplit: null })
    const plan = planView({ ...input, expectedSplit: EXPECTED })
    expect(plan).toMatchObject({ blocked: 'split-expected', orders: [], expectedSplit: EXPECTED, provisional: false, date: IB_TODAY })
  })

  test('a blocked plan keeps the assumed splits and days it was given', async () => {
    const input = await inputs()
    const assumedSplits = [{ effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 0, avgBefore: null, shares: 0, avg: null }]
    expect(planView({ ...input, assumedSplits, notCountedYet: IB_PREV, expectedSplit: EXPECTED })).toMatchObject({ blocked: 'split-expected', assumedSplits, notCountedYet: IB_PREV })
  })

  test('paused wins over it: a run that is not active stays paused', async () => {
    const input = await inputs({ status: 'paused' })
    expect(planView({ ...input, expectedSplit: EXPECTED })).toMatchObject({ blocked: 'paused', expectedSplit: EXPECTED, orders: [] })
  })

  test('a caller that leaves it out does not compile', async () => {
    const { expectedSplit: _left, ...input } = { ...(await inputs()), expectedSplit: null }
    // @ts-expect-error expectedSplit is required
    const leftOut = () => planView(input)
    expect(leftOut).toBeInstanceOf(Function)
  })
})

describe('the plan the run page and the resend read', () => {
  test('the run detail is blocked and says which entry; "sent" is none', async () => {
    const s = await setup()
    const detail = await loadIbDetail(await s.run(), s.deps)
    expect(detail.plan).toMatchObject({ blocked: 'split-expected', orders: [], expectedSplit: EXPECTED, date: IB_TODAY })
    expect(detail.sent).toBe('none')
  })

  test('resendIfChanged answers null and logIbPlan blocked, and write nothing', async () => {
    const s = await setup()
    expect(await resendIfChanged(await s.run(), 'en', s.deps)).toBeNull()
    expect(await logIbPlan(await s.run(), 'en', s.deps)).toBe('blocked')
    expect(s.f.ib.logs).toEqual([])
  })

  test('once the entry is dismissed both go on', async () => {
    const s = await setup()
    await s.f.repos.splitCalendarRepo.dismiss(1)
    expect((await loadIbDetail(await s.run(), s.deps)).plan).toMatchObject({ blocked: null, expectedSplit: null })
    expect(await resendIfChanged(await s.run(), 'en', s.deps)).not.toBeNull()
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['resend'])
  })

  test('a day after the entry\'s own is blocked too: the entry stays until something answers it', async () => {
    const s = await setup()
    s.f.cal.rows[0]!.effectiveOn = IB_PREV
    expect((await loadIbDetail(await s.run(), s.deps)).plan).toMatchObject({ blocked: 'split-expected', expectedSplit: { effectiveOn: IB_PREV } })
  })

  test('an entry dated after the order day does not block it; after the close the order day is the next one', async () => {
    const s = await setup()
    s.f.cal.rows[0]!.effectiveOn = '2026-12-09'
    expect((await loadIbDetail(await s.run(), s.deps)).plan.blocked).toBeNull()
    const evening = { repos: s.f.repos, now: { today: IB_TODAY, time: '17:00' } }
    expect((await loadIbDetail(await s.run(), evening)).plan).toMatchObject({ blocked: 'split-expected', date: '2026-12-09' })
  })
})

describe('a logged row read again', () => {
  test('is not blocked by the calendar: the check expects no split', async () => {
    const s = await setup({ listed: false })
    const logged = await logIbPlan(await s.run(), 'en', s.deps)
    if (logged === 'blocked') throw new Error('the plan is blocked')
    s.f.ib.logs[0]!.kind = 'morning'
    s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
    const parts = await loadIbParts(await s.run(), s.f.repos, IB_TODAY)
    const check = checkLog(s.f.ib.logs[0]!, parts, await s.f.repos.ibRefPriceRepo.get('TQQQ', IB_TODAY))
    expect(check).toMatchObject({ same: true, now: { blocked: null, expectedSplit: null } })
  })
})
