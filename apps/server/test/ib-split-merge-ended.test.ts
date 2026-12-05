import { describe, expect, test } from 'bun:test'
import { autoMergeSplit } from '../src/domain/ib/split-merge-run'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { enter, TUE_AM } from './ib-owner-split-fixture'
import { answerDays, days, depsOf, merge, OWNER_ON, ownerEntry, provider } from './ib-split-merge-fixture'

const MON = '2026-12-07'
const LATER = [{ effectiveOn: MON, ratioNum: 2, ratioDen: 1 }]

/**
 * Run `id`: cycle 1 bought 10 shares on 12-02, the owner's 2-for-1 of 12-03 answered inside it, all 20 sold on 12-04, so it ended and cycle 2
 * opened on 12-07. Run `live` has a live answer to the same day. The provider's record of the split is dated 12-07.
 */
async function endedAndLive() {
  const s = await ibSetup(TUE_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 10, 900_000n, '2026-12-02')
  expect((await enter(s, id, ownerEntry)).status).toBe(201)
  await seedIbFill(s, id, 'sell', 20, 950_000n, '2026-12-04')
  for (const day of ['2026-12-01', '2026-12-02', OWNER_ON, '2026-12-04', MON]) await seedClose(s, 'TQQQ', day, 900_000n)
  expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle.seq).toBe(2)
  const live = await newIbRun(s, { name: 'live', splits: 20, costPpm: 0 })
  startCycleOn(s, live, '2026-12-01')
  await seedIbFill(s, live, 'buy', 10, 900_000n, '2026-12-02')
  await s.f.repos.ibCorrectionRepo.insert({ runId: live, kind: 'split', effectiveOn: OWNER_ON, ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null })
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

  test('by the route: the run whose latest cycle started after the pair\'s earlier day is ib-cycle-closed; the other run\'s press merges and leaves the ended cycle as it was', async () => {
    const { s, id, live, cyclesOf, daysOf } = await endedAndLive()
    const [before, beforeDays] = [await cyclesOf(), await daysOf()]

    expect(await merge(s, id)).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    expect(days(s)).toEqual([[OWNER_ON, 'owner'], [MON, 'provider']])

    expect(await merge(s, live)).toEqual({ status: 204, body: null })

    expect(days(s)).toEqual([[MON, 'provider']])
    expect([answerDays(s, id), answerDays(s, live)]).toEqual([[OWNER_ON], [MON]])
    expect(await cyclesOf()).toEqual(before)
    expect(await daysOf()).toEqual(beforeDays)
  })
})
