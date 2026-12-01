import { describe, expect, test } from 'bun:test'
import { loadIbParts } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, silence } from './ib-day-fixture'
import { waiting, type Setup } from './ib-expected-split-fixture'

async function check(s: Setup, row: IbDayLogRow) {
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  return checkLog(row, await loadIbParts(run, s.f.repos, IB_TODAY), await s.f.repos.ibRefPriceRepo.get(run.ticker, row.tradeDate))
}

// the 07:00 pass skips the day: the calendar lists a 2-for-1 split of today and nothing has answered it
async function skipped() {
  const s = await waiting({ premarket: 505_000n })
  const restore = silence()
  try {
    expect(await runIbMorning(s.deps, { last: true })).toMatchObject({ skipped: 1 })
  } finally {
    restore()
  }
  return { s, row: s.f.ib.logs[0]! }
}

describe('checkLog of a row logged as blocked by an expected split', () => {
  test('is the same as it was: the entry comes from the row\'s state, with no change in the star price, the reference or the orders', async () => {
    const { s, row } = await skipped()
    const logged = JSON.parse(row.stateJson)
    expect(logged).toMatchObject({ blocked: 'split-expected', expectedSplit: { numerator: 2, denominator: 1, effectiveOn: IB_TODAY } })
    const res = await check(s, row)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.now).toMatchObject({ blocked: 'split-expected', expectedSplit: logged.expectedSplit, orders: [] })
  })

  test('stays the same when the entry was dismissed since: the row is checked as it was', async () => {
    const { s, row } = await skipped()
    await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
    expect(await check(s, row)).toMatchObject({ same: true, fields: [], ordersChanged: false })
  })

  test('a row whose state holds no entry is read with none, as before: a plan that is not blocked, so it differs', async () => {
    const { s, row } = await skipped()
    const { expectedSplit: _dropped, ...state } = JSON.parse(row.stateJson)
    const res = await check(s, { ...row, stateJson: JSON.stringify(state) })
    expect(res.now.blocked).toBeNull()
    expect(res.same).toBe(false)
    expect(res.fields.map((f) => f.field)).toContain('ref.price')
  })

  test('a row that was not blocked by an entry is read with none, though the calendar lists one now', async () => {
    const s = await waiting({ premarket: 505_000n })
    s.f.cal.rows[0]!.dismissedAt = 1
    expect(await runIbMorning(s.deps, { last: false })).toMatchObject({ sent: 1 })
    const row = s.f.ib.logs[0]!
    expect(JSON.parse(row.stateJson).blocked).toBeNull()
    s.f.cal.rows[0]!.dismissedAt = null
    const res = await check(s, row)
    expect(res.now.blocked).toBeNull()
    expect(res).toMatchObject({ same: true, ordersChanged: false })
  })
})
