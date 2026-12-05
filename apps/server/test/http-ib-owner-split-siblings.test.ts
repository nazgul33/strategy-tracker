import { describe, it, expect, spyOn } from 'bun:test'
import { newIbRun, seedClose, seedIbCorrection, seedIbFill, startCycleOn } from './ib-http-fixture'
import { addRun, DAY, enter, hold, position, sell, THU_AM } from './ib-owner-split-fixture'

const split = (effectiveOn: string, ratioNum = 3, ratioDen = 2) => ({ effectiveOn, ratioNum, ratioDen })
const HALVE = split(DAY, 1, 2)

describe('IB split entered by hand: the other runs on the ticker', () => {
  it('releases a sibling\'s closes hold that it covers; one it does not cover stays', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    const { s, id } = await position()
    const closes = await addRun(s, 10, 'closes')
    const premarket = await addRun(s, 10, 'premarket')
    // a closes hold from DAY is about the split of 2026-12-07 (the previous trading day): a split of 2026-12-04 is before that window
    await hold(s, closes)
    await s.f.repos.ibRunRepo.updateStatus(premarket, 'paused', 'split-suspected')
    await s.f.repos.ibHoldRepo.insert({ runId: premarket, fromDate: DAY, toDate: null, reason: 'split-suspected', splitTrigger: 'premarket', priceBefore: 900_000n, priceAfter: 450_000n })
    const statusOf = (runId: number) => s.f.ib.runs.find((r) => r.id === runId)!
    const holdOf = (runId: number) => s.f.ib.holds.filter((h) => h.runId === runId)

    expect((await enter(s, id, split('2026-12-04'))).status).toBe(201)
    expect([statusOf(closes).status, statusOf(closes).holdReason, holdOf(closes)[0]!.toDate]).toEqual(['paused', 'split-suspected', null])
    expect([statusOf(premarket).status, holdOf(premarket)[0]!.toDate]).toEqual(['paused', null])

    // 2026-12-07 is the day the closes hold is about, and not the premarket hold's day
    expect((await enter(s, id, split('2026-12-07'))).status).toBe(201)
    expect([statusOf(closes).status, statusOf(closes).holdReason, holdOf(closes)[0]!.toDate]).toEqual(['active', null, DAY])
    expect([statusOf(premarket).status, holdOf(premarket)[0]!.toDate]).toEqual(['paused', null])

    // the premarket hold's own day releases it
    expect((await enter(s, id, split(DAY))).status).toBe(201)
    expect([statusOf(premarket).status, statusOf(premarket).holdReason, holdOf(premarket)[0]!.toDate]).toEqual(['active', null, DAY])
    // the entering run was never held and nothing else changed; each release logged one line
    expect(statusOf(id).status).toBe('active')
    expect(log.mock.calls.map((c) => c[1])).toEqual([{ runId: closes, splitOn: '2026-12-07' }, { runId: premarket, splitOn: DAY }])
    log.mockRestore()
  })

  it('the entry\'s refusal lists every run it breaks, ascending', async () => {
    const { s, id } = await position()
    const first = await addRun(s, 10, 'first')
    const second = await addRun(s, 10, 'second')
    const third = await addRun(s, 10, 'third')
    s.setNow(THU_AM)
    for (const run of [third, first, second]) expect((await sell(s, run, 8)).status).toBe(201)
    const res = await enter(s, id, HALVE)
    expect(res).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [first, second, third] } })
    expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])
  })

  it('a run whose own write would be ib-split-answer-first: the sibling that breaks is named', async () => {
    const s = (await position()).s
    const id = await newIbRun(s, { name: 'own', splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
    await seedIbFill(s, id, 'sell', 8, 1_000_000n, '2026-12-04')
    await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
    // a provider's 1-for-10 split of 12-03 is assumed: the booked sell of 8 is more than the 1 share left, and a new split cannot mend that
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 1, denominator: 10 }, [], null)
    const other = await addRun(s, 10, 'other')
    await seedIbCorrection(s, other, { kind: 'none', effectiveOn: '2026-12-03' })
    await seedIbFill(s, other, 'sell', 8, 900_000n, '2026-12-07')
    const body = { effectiveOn: '2026-12-04', ratioNum: 1, ratioDen: 2 }
    expect(await enter(s, id, body)).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [other] } })
    // with the sibling out of the way the entering run's own refusal shows
    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null)
    expect(await enter(s, id, body)).toEqual({ status: 422, body: { error: 'ib-split-answer-first' } })
  })
})
