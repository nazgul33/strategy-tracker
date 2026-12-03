import { describe, test, expect } from 'bun:test'
import { logRow } from '../src/domain/ib/day-log'
import { loadIbParts } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { loadIbDetail } from '../src/domain/ib/runs'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence, type Fakes } from './ib-day-fixture'

// N 20, pool 200_000: 175 shares at 10.00 are T 17.5, which is second-half with the default 19.0 and reverse above 17.4.
async function logged(shares = 175, close07 = 100_000n) {
  const s = await ibDaySetup({}, { runs: 0 })
  const runId = await addIbRun(s.f, 'TQQQ', 'Tq', '2026-12-02')
  await ibFill(s.f, runId, 'buy', shares, 100_000n, '2026-12-04')
  await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n], ['2026-12-04', 100_000n], ['2026-12-07', close07], ['2026-12-08', 100_000n]])
  const restore = silence()
  try {
    expect(await runIbMorning(s.deps, { last: false })).toMatchObject({ sent: 1 })
  } finally {
    restore()
  }
  const change = (effectiveOn: string, tenths: number | null, onPrice = false) =>
    s.f.ib.reverseChanges.push({ id: s.f.ib.reverseChanges.length + 1, runId, cycleId: s.f.ib.cycles[0]!.id, effectiveOn, reverseAboveTenths: tenths, reverseOnPrice: onPrice, createdAt: 'x' })
  /** Writes the row of `kind` for `day` from the plan the run page reads then, as the job and "Resend" do. */
  const logPlan = async (kind: 'morning' | 'resend', day: string) => {
    const detail = await loadIbDetail((await s.f.repos.ibRunRepo.get(runId))!, { repos: s.f.repos, now: { today: day, time: '09:00' } })
    const id = await s.f.repos.ibDayLogRepo.insert(logRow(kind, runId, detail.cycle.seq, detail.plan))
    return (await s.f.repos.ibDayLogRepo.get(runId, id))!
  }
  return { ...s, runId, row: s.f.ib.logs[0]!, change, logPlan }
}

async function check(f: Fakes, runId: number, row: IbDayLogRow, orderDay = IB_TODAY) {
  const run = (await f.repos.ibRunRepo.get(runId))!
  return checkLog(row, await loadIbParts(run, f.repos, orderDay), await f.repos.ibRefPriceRepo.get(run.ticker, row.tradeDate))
}

describe('checkLog with a reverse threshold', () => {
  test('the plan records the threshold it used', async () => {
    const { row } = await logged()
    expect(JSON.parse(row.stateJson)).toMatchObject({ kind: 'second-half', reverseAboveTenths: 190 })
  })

  test('a 04:30 row logged with 190, then a change from that day to 174: the row checks same: true', async () => {
    const { f, runId, row, change } = await logged()
    change(IB_TODAY, 174)
    expect(await check(f, runId, row)).toMatchObject({ same: true, fields: [], ordersChanged: false })
  })

  test('the resend row logged after the change (174) checks same: true', async () => {
    const { f, runId, row, change, logPlan } = await logged()
    change(IB_TODAY, 174)
    const resent = await logPlan('resend', IB_TODAY)
    expect(JSON.parse(resent.stateJson)).toMatchObject({ kind: 'reverse', reverseAboveTenths: 174 })
    const res = await check(f, runId, resent)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.now).toMatchObject({ kind: 'reverse', reverseAboveTenths: 174 })
    expect(await check(f, runId, row)).toMatchObject({ same: true })
  })

  test('a row whose state records the box is checked with it fixed for its morning', async () => {
    // 12-07 closes at 8.40, under the exit line 8.50 of the 10.00 average: the box alone would enter reverse mode on 12-08
    const { f, runId, row, change, logPlan } = await logged(175, 84_000n)
    expect(JSON.parse(row.stateJson)).toMatchObject({ kind: 'second-half', reverseAboveTenths: 190, reverseOnPrice: false })
    change(IB_TODAY, null, true)
    const resent = await logPlan('resend', IB_TODAY)
    expect(JSON.parse(resent.stateJson)).toMatchObject({ kind: 'reverse', reverseAboveTenths: 190, reverseOnPrice: true })
    expect(await check(f, runId, row)).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(await check(f, runId, resent)).toMatchObject({ same: true, fields: [], ordersChanged: false })
  })

  test('a row without the field (written before this change) is checked with the stored schedule: same: true for a default run', async () => {
    const { f, runId, row } = await logged()
    const { reverseAboveTenths: _gone, ...old } = JSON.parse(row.stateJson)
    expect(await check(f, runId, { ...row, stateJson: JSON.stringify(old) })).toMatchObject({ same: true, fields: [] })
  })

  test('a row without the field reads the change list for its morning', async () => {
    const { f, runId, row, change } = await logged()
    change(IB_TODAY, 174)
    const { reverseAboveTenths: _gone, ...old } = JSON.parse(row.stateJson)
    const res = await check(f, runId, { ...row, stateJson: JSON.stringify(old) })
    expect(res.same).toBe(false)
    expect(res.fields).toContainEqual({ field: 'kind', logged: 'second-half', now: 'reverse' })
  })

  test('a row whose state records 300 under 20 splits is checked with the stored schedule', async () => {
    // 195 shares at 10.00 are T 19.5: reverse by default (above 19.0), not above 30.0
    const { f, runId, row } = await logged(195)
    expect(JSON.parse(row.stateJson)).toMatchObject({ kind: 'reverse', reverseAboveTenths: 190 })
    const edited = { ...JSON.parse(row.stateJson), reverseAboveTenths: 300 }
    expect(await check(f, runId, { ...row, stateJson: JSON.stringify(edited) })).toMatchObject({ same: true, fields: [] })
  })

  test('a row of the day after a "next day" change checks with its own logged value', async () => {
    const { f, runId, change, logPlan } = await logged()
    change('2026-12-09', 130)
    const next = await logPlan('morning', '2026-12-09')
    // the assumed sales of 12-08 leave 132 shares, T 13.2: above 13.0, not above 14.0
    expect(JSON.parse(next.stateJson)).toMatchObject({ kind: 'reverse', reverseAboveTenths: 130 })
    expect(await check(f, runId, next, '2026-12-09')).toMatchObject({ same: true, fields: [] })
    // the stored list says something else from that day now; the row is still read with the value it was written with
    f.ib.reverseChanges[0]!.reverseAboveTenths = 140
    expect(await check(f, runId, next, '2026-12-09')).toMatchObject({ same: true, fields: [], ordersChanged: false })
  })
})
