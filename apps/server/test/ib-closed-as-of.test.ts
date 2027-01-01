import { describe, expect, test } from 'bun:test'
import { roundDiv } from '@st/core/money'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { WED } from './ib-assumed-http-fixture'
import { closedScenario, closeRun, reading, seededRun, type SeededRun } from './ib-closed-as-of-fixture'
import { priceAtLastClose } from './ib-day-fixture'

const AFTER_CLOSE = '2026-12-09T22:05:00Z'
const MON_12_14 = '2026-12-14T15:00:00Z'
const detailOf = async (s: SeededRun) => (await s.req('GET', `/api/ib/runs/${s.runId}`)).body

/** The provider's 2-for-1 split dated `on`, recorded with every stored close and high of the ticker halved, as the recorder stores it. */
async function recordSplit(s: SeededRun, on: string): Promise<void> {
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: on, numerator: 2, denominator: 1 }, [])
  for (const r of s.f.priceHistory.filter((x) => x.ticker === 'TQQQ')) {
    r.close = roundDiv(r.close, 2n)
    if (r.high !== undefined && r.high !== null) r.high = roundDiv(r.high, 2n)
  }
}

describe('a closed run is read as of its close date', () => {
  test("closed at 10:00 on C with no close for C: the last close and the value are at C-1's close", async () => {
    const s = await closedScenario()
    const d = await detailOf(s)
    expect(d.lastClose).toEqual({ date: A_NEXT, close: '310000' })
    expect(d.books).toMatchObject({ shares: 112, evalCents: 347_200 })
    expect(d.plan.date).toBe(WED)
  })

  test("C's close stored, clock 17:05 on C: the reading moves once", async () => {
    const s = await closedScenario()
    await s.close(WED, 300_000n, 301_000n)
    s.setNow(AFTER_CLOSE)
    const d = await detailOf(s)
    expect(d.lastClose).toEqual({ date: WED, close: '300000' })
    expect(d.plan).toMatchObject({ date: '2026-12-10', t: '8.486', prevCloses: ['312000', '318000', '320000', '310000', '300000'] })
    expect(d.books).toMatchObject({ shares: 136, evalCents: 408_000, valueCents: 983_724 })
  })

  test('a later 2-for-1 provider split and later closes move nothing', async () => {
    const s = await closedScenario()
    await s.close(WED, 300_000n, 301_000n)
    s.setNow(AFTER_CLOSE)
    const before = await reading(s)
    await recordSplit(s, '2026-12-10')
    await s.close('2026-12-10', 17_000n, 17_100n)
    await s.close('2026-12-11', 12_000n, 12_100n)
    s.setNow(MON_12_14)
    expect(await reading(s)).toEqual(before)
  })

  test('the same story with the run paused instead: the detail differs (the control)', async () => {
    const s = await seededRun()
    await s.close(WED, 300_000n, 301_000n)
    expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'paused' })).status).toBe(200)
    s.setNow(AFTER_CLOSE)
    const before = await reading(s)
    await recordSplit(s, '2026-12-10')
    await s.close('2026-12-10', 17_000n, 17_100n)
    await s.close('2026-12-11', 12_000n, 12_100n)
    s.setNow(MON_12_14)
    expect(await reading(s)).not.toEqual(before)
  })

  test('closed in the evening (17:05 on C): the detail before and after the PATCH deep-equal apart from the run, its close date and the blocked plan', async () => {
    const s = await seededRun(AFTER_CLOSE)
    priceAtLastClose(s.f)
    await s.close(WED, 300_000n, 301_000n)
    const before = await detailOf(s)
    await closeRun(s)
    const after = await detailOf(s)
    expect(after.run).toEqual({ ...before.run, status: 'closed', closedOn: WED })
    expect(after.plan.blocked).toBe('paused')
    // A blocked plan keeps the figures of its morning and the assumed-day steps and blanks what the plan builds (`planView`).
    const blank = { provisional: false, buyAmountCents: 0, starPrice: null, starPpm: null, ref: null, orders: [] }
    expect(after.plan).toMatchObject(blank)
    expect(before.plan.orders.length).toBeGreaterThan(0)
    expect(after.plan.warnings).toEqual(before.plan.warnings)
    expect(before.plan.explain.slice(0, after.plan.explain.length)).toEqual(after.plan.explain)
    const kept = ({ run: _r, plan, ...rest }: any) => {
      const { blocked: _b, provisional: _p, buyAmountCents: _a, starPrice: _s, starPpm: _m, ref: _f, orders: _o, explain: _e, ...figures } = plan
      return { ...rest, plan: figures }
    }
    expect(kept(after)).toEqual(kept(before))
  })

  test("closed on Saturday 2026-12-12 (the clock): reads as of Monday 2026-12-14, deep-equal to the run closed at 17:05 on Friday 12-11 once 12-11's close is stored; fillDate is 2026-12-12", async () => {
    const more: [string, bigint][] = [[WED, 300_000n], ['2026-12-10', 295_000n], ['2026-12-11', 290_000n], ['2026-12-14', 280_000n]]
    const fri = await closedScenario('2026-12-11T22:05:00Z', more)
    const sat = await closedScenario('2026-12-12T15:00:00Z', more)
    // 17:05 on Monday: the fill dialog's own default (`fillDay`) is Monday, past both close dates.
    for (const s of [fri, sat]) s.setNow('2026-12-14T22:05:00Z')
    expect(await reading(sat)).toEqual(await reading(fri))
    expect((await detailOf(sat)).lastClose).toEqual({ date: '2026-12-11', close: '290000' })
    expect((await detailOf(sat)).fillDate).toBe('2026-12-12')
    expect((await detailOf(fri)).fillDate).toBe('2026-12-11')
    expect((await detailOf(sat)).plan.date).toBe('2026-12-14')
  })

  test('an active and a paused run on the same ticker read as before the other run closed (C5)', async () => {
    const s = await seededRun()
    await s.close(WED, 300_000n, 301_000n)
    const base = await detailOf(s)
    // The same rows with a close date no live run has: the cut must not touch a run that is not closed.
    s.f.ib.runs.find((r) => r.id === s.runId)!.closedOn = A_DAY
    expect(await detailOf(s)).toEqual({ ...base, run: { ...base.run, closedOn: A_DAY } })
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    const paused = await detailOf(s)
    s.f.ib.runs.find((r) => r.id === s.runId)!.closedOn = null
    expect(await detailOf(s)).toEqual({ ...paused, run: { ...paused.run, closedOn: null } })
  })
})
