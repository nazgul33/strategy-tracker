import { describe, expect, test } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { autoMergeSplit } from '../src/domain/ib/split-merge-run'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { enter, TUE_AM } from './ib-owner-split-fixture'
import { answer, answerDays, days, depsOf, merge, OWNER_ON, ownerEntry, provider } from './ib-split-merge-fixture'
import { nyNow } from './ny-now-fixture'

const MON = '2026-12-07'
// the days of the pair on the run with no funds
const LATE_OWNER = '2026-12-10'
const LATE_PROVIDER = '2026-12-11'
// A well-formed token no write asks for: the merge of a locked run writes nothing, so whatever is accepted changes nothing.
const NO_END = '000000000000'
const LATER = [{ effectiveOn: MON, ratioNum: 2, ratioDen: 1, afterClose: false }]

/**
 * Run `id`: cycle 1 bought 10 shares on 12-02, the owner's 2-for-1 of 12-03 answered inside it, all 20 sold on `soldOn` (12-04), so it ended and
 * cycle 2 opened the next trading day. Run `live` (unless `withLive` is false) has a live answer to the same day. The provider's record of the
 * split is dated 12-07.
 */
async function endedAndLive({ soldOn = '2026-12-04', withLive = true } = {}) {
  const s = await ibSetup(TUE_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 10, 900_000n, '2026-12-02')
  expect((await enter(s, id, ownerEntry)).status).toBe(201)
  await seedIbFill(s, id, 'sell', 20, 950_000n, soldOn)
  for (const day of ['2026-12-01', '2026-12-02', OWNER_ON, '2026-12-04', MON]) await seedClose(s, 'TQQQ', day, 900_000n)
  expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle.seq).toBe(2)
  const live = withLive ? await newIbRun(s, { name: 'live', splits: 20, costPpm: 0 }) : 0
  if (withLive) {
    startCycleOn(s, live, '2026-12-01')
    await seedIbFill(s, live, 'buy', 10, 900_000n, '2026-12-02')
    await s.f.repos.ibCorrectionRepo.insert({ runId: live, kind: 'split', effectiveOn: OWNER_ON, ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null })
  }
  await provider(s, MON)
  const cyclesOf = async () => (await s.req('GET', `/api/ib/runs/${id}/cycles`)).body
  const daysOf = async () => (await s.req('GET', `/api/ib/runs/${id}/cycles/1/days?limit=100`)).body
  return { s, id, live, cyclesOf, daysOf, answerId: s.f.ib.corrections.find((c) => c.runId === id)!.id }
}

// The controller's call 3: an answer dated inside an ended cycle is never moved by a merge, and nothing an ended cycle shows reads the owner's row.
describe('a merge and an ended cycle', () => {
  test('automatic: the live answers move, the ended cycle\'s answer stays, the owner\'s row is deleted; the ended cycle\'s figures, days and later splits are as they were', async () => {
    const { s, id, live, cyclesOf, daysOf, answerId } = await endedAndLive()
    const [before, beforeDays] = [await cyclesOf(), await daysOf()]
    expect(before.map((c: { seq: number; laterSplits: unknown }) => [c.seq, c.laterSplits])).toEqual([[2, []], [1, LATER]])
    expect(beforeDays.total).toBeGreaterThan(0)

    const res = await autoMergeSplit(depsOf(s), { ticker: 'TQQQ', effectiveOn: MON, numerator: 2, denominator: 1 })

    expect(res).toEqual({ outcome: 'merged', pair: { ownerOn: OWNER_ON, providerOn: MON, ratioNum: 2, ratioDen: 1 } })
    expect(days(s)).toEqual([[MON, 'provider']])
    expect([answerDays(s, id), answerDays(s, live)]).toEqual([[OWNER_ON], [MON]])
    expect(s.f.ib.corrections.find((c) => c.runId === id)!.id).toBe(answerId)
    expect(await cyclesOf()).toEqual(before)
    expect(await daysOf()).toEqual(beforeDays)
    expect((await cyclesOf())[1].laterSplits).toEqual(LATER)
    // an owner's entry for the day an ended cycle's answer stands on is locked
    expect(await enter(s, id, { ...ownerEntry, ratioNum: 3, ratioDen: 2, replaceAnswer: answerId })).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    expect(days(s)).toEqual([[MON, 'provider']])
  })

  // Changed under fix 2: the pressing run's date check is on the dates its merge writes. The run whose answer is in the ended cycle has nothing to move.
  test('by the route, pressed on the id run: 204, the live answer moves, the ended cycle\'s stays and its figures and days are as they were', async () => {
    const { s, id, live, cyclesOf, daysOf } = await endedAndLive()
    const [before, beforeDays] = [await cyclesOf(), await daysOf()]

    expect(await merge(s, id)).toEqual({ status: 204, body: null })

    expect(days(s)).toEqual([[MON, 'provider']])
    expect([answerDays(s, id), answerDays(s, live)]).toEqual([[OWNER_ON], [MON]])
    expect(await cyclesOf()).toEqual(before)
    expect(await daysOf()).toEqual(beforeDays)
  })

  test('a lone run whose latest cycle starts between the two days, its answer to the owner\'s (earlier) day in the ended cycle: merge is 204, the owner\'s row is deleted, the answer stays, the plan is no longer split-merge, the ended cycle\'s figures are unchanged', async () => {
    const { s, id, cyclesOf, daysOf } = await endedAndLive({ soldOn: '2026-12-03', withLive: false })
    // cycle 2 starts 12-04, between the owner's 12-03 and the provider's 12-07
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body).toMatchObject({ cycle: { seq: 2, startDate: '2026-12-04' }, plan: { blocked: 'split-merge' } })
    const strip = (cycles: { laterSplits: unknown }[]) => cycles.map(({ laterSplits: _, ...rest }) => rest)
    const [before, beforeDays] = [strip(await cyclesOf()), await daysOf()]

    expect(await merge(s, id)).toEqual({ status: 204, body: null })

    expect(days(s)).toEqual([[MON, 'provider']])
    expect(answerDays(s, id)).toEqual([OWNER_ON])
    const plan = (await s.req('GET', `/api/ib/runs/${id}`)).body.plan
    expect([plan.blocked === 'split-merge', plan.splitBlock]).toEqual([false, null])
    expect(strip(await cyclesOf())).toEqual(before)
    expect(await daysOf()).toEqual(beforeDays)
  })

  test('a lone run whose latest cycle starts between the two days, the owner\'s (later) day with an answer on it: merge is ib-cycle-closed, nothing written; once the answer is taken back it is 204', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    // cycle 1: 10 shares sold on 12-02 with the provider's split of that day answered "no split", so cycle 2 opens on 12-03
    await seedIbFill(s, id, 'buy', 10, 900_000n, '2026-12-01')
    await seedIbFill(s, id, 'sell', 10, 950_000n, '2026-12-02')
    await answer(s, id, '2026-12-02', 'none')
    for (const day of ['2026-12-01', '2026-12-02', OWNER_ON, '2026-12-04']) await seedClose(s, 'TQQQ', day, 900_000n)
    await provider(s, '2026-12-02')
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle).toMatchObject({ seq: 2, startDate: OWNER_ON })
    // the owner's split of 12-04 is the later day and is answered inside cycle 2
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 2, denominator: 1 })
    const answerId = await answer(s, id, '2026-12-04')
    const rows = () => [days(s), s.f.ib.corrections.map((c) => [c.id, c.effectiveOn, c.kind])]
    const before = rows()

    expect(await merge(s, id, { action: 'merge' }, '2026-12-04')).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    expect(rows()).toEqual(before)

    expect((await s.req('DELETE', `/api/ib/runs/${id}/corrections/${answerId}`)).status).toBe(204)
    expect(await merge(s, id, { action: 'merge' }, '2026-12-04')).toEqual({ status: 204, body: null })
    expect(days(s)).toEqual([['2026-12-02', 'provider']])
  })

  test('automatic: an answer to the provider\'s day in an earlier cycle does not stop the merge (the touched run is judged on its latest cycle)', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    // cycle 1 ended on 12-07; its answer "no split" to the provider's split of 12-03 is locked; the owner's 12-07 split is cycle 2's
    await seedIbFill(s, id, 'buy', 10, 900_000n, '2026-12-02')
    await seedIbFill(s, id, 'sell', 10, 950_000n, '2026-12-04')
    await answer(s, id, OWNER_ON, 'none')
    for (const day of ['2026-12-01', '2026-12-02', OWNER_ON, '2026-12-04', MON]) await seedClose(s, 'TQQQ', day, 900_000n)
    await provider(s, OWNER_ON)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle).toMatchObject({ seq: 2, startDate: MON })
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: MON, numerator: 2, denominator: 1 })

    expect(await autoMergeSplit(depsOf(s), { ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })).toEqual({
      outcome: 'merged', pair: { ownerOn: MON, providerOn: OWNER_ON, ratioNum: 2, ratioDen: 1 },
    })
    expect(days(s)).toEqual([[OWNER_ON, 'provider']])
    expect(answerDays(s, id)).toEqual([OWNER_ON])
  })
})

// A run whose latest cycle has ended already writes nothing of its own: a merge deletes the owner's row and neither asks nor stores a closing.
describe('a merge on a run whose latest cycle ended with no funds', () => {
  test.each(['pressed', 'automatic'] as const)('%s: merged, the owner\'s row is deleted, nothing is written for the run', async (how) => {
    const s = await ibSetup('2026-12-14T15:00:00Z')
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-07')
    // 200 shares bought at 10.00 and sold at 0.0005: the reserve cannot fund the next cycle, which stays unopened
    await seedIbFill(s, id, 'buy', 200, 100_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 200, 5n, '2026-12-08')
    await seedClose(s, 'TQQQ', LATE_PROVIDER, 100_000n)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: LATE_OWNER, numerator: 2, denominator: 1 })
    await provider(s, LATE_PROVIDER)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.plan).toMatchObject({ blocked: 'split-merge' })
    const written = () => [s.f.ib.settles, s.f.ib.fills.length, s.f.ib.corrections, s.f.ib.cycles.length]
    const before = written()

    if (how === 'pressed') {
      expect(await merge(s, id, { action: 'merge' }, LATE_OWNER)).toEqual({ status: 204, body: null })
    } else {
      const deps = { repos: s.f.repos, now: nyNow('2026-12-14', '10:00') }
      expect(await autoMergeSplit(deps, { ticker: 'TQQQ', effectiveOn: LATE_PROVIDER, numerator: 2, denominator: 1 }))
        .toEqual({ outcome: 'merged', pair: { ownerOn: LATE_OWNER, providerOn: LATE_PROVIDER, ratioNum: 2, ratioDen: 1 } })
    }

    expect(days(s)).toEqual([[LATE_PROVIDER, 'provider']])
    expect(written()).toEqual(before)
    expect(s.f.ib.settles).toEqual([])
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.plan.blocked).toBe('no-funds')
  })
})

// An accepted sell-out locks the cycle by its `close` record until the order day reaches the end morning; a merge on such a run is the same
// no-write case: the pair lies before the cycle's start, so there is no answer to move and no closing to store.
describe('a merge pressed on a run locked by an accepted sell-out whose end morning the order day has not reached', () => {
  test('204 with acceptCycleEnd: the owner\'s row is deleted, still one settle record and one cycle', async () => {
    const s = await ibSetup('2026-12-08T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-02', numerator: 2, denominator: 1 })
    await provider(s, '2026-12-03')
    await seedIbFill(s, id, 'buy', 10, 100_000n, '2026-12-07')
    const sellOut = { side: 'sell', shares: 10, price: '11', fee: '0', filledOn: '2026-12-08' }
    expect((await s.req('POST', `/api/ib/runs/${id}/fills`, sellOut)).status).toBe(409)
    expect((await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...sellOut, ...a }))).status).toBe(201)
    expect(s.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true }])
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '10', fee: '0', filledOn: '2026-12-08' })).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    const before = [s.f.ib.settles, s.f.ib.fills.length, s.f.ib.corrections, s.f.ib.cycles.length]

    expect(await merge(s, id, { action: 'merge', acceptCycleEnd: NO_END }, '2026-12-02')).toEqual({ status: 204, body: null })

    expect(days(s)).toEqual([['2026-12-03', 'provider']])
    expect([s.f.ib.settles, s.f.ib.fills.length, s.f.ib.corrections, s.f.ib.cycles.length]).toEqual(before)
    expect(s.f.ib.settles).toHaveLength(1)
    expect(s.f.ib.cycles).toHaveLength(1)
  })
})
