import { describe, expect, test } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { logRow } from '../src/domain/ib/day-log'
import { loadIbParts } from '../src/domain/ib/load'
import { checkLog, loggedSplitBlock } from '../src/domain/ib/log-check'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { planView } from '../src/domain/ib/view'
import { runIbMorning } from '../src/pipeline/ib-day'
import { NO_ASSUMED } from './ib-assumed-fixture'
import { IB_TODAY, ibDaySetup, ibFill, noneCorrection, seedCloses, silence } from './ib-day-fixture'
import { waiting, type Setup } from './ib-expected-split-fixture'

async function check(s: Setup, row: IbDayLogRow) {
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  return checkLog(row, await loadIbParts(run, s.f.repos, IB_TODAY))
}

// the 07:00 pass skips the day: the calendar lists a 2-for-1 split of today and nothing has answered it
async function skipped() {
  const s = await waiting({ premarket: 505_000n })
  const restore = silence()
  try {
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
  } finally {
    restore()
  }
  return { s, row: s.f.ib.logs[0]! }
}

const FRI = '2026-12-04'
const OWNER_ON = '2026-12-03'

async function holding(): Promise<Setup> {
  const s = await ibDaySetup({}, { premarket: 1_010_000n })
  s.f.ib.cycles[0]!.startDate = '2026-12-01'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n], ['2026-12-07', 1_000_000n]])
  return s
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
    const s = await waiting({ premarket: 1_010_000n })
    s.f.cal.rows[0]!.dismissedAt = 1
    expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    const row = s.f.ib.logs[0]!
    expect(JSON.parse(row.stateJson).blocked).toBeNull()
    s.f.cal.rows[0]!.dismissedAt = null
    const res = await check(s, row)
    expect(res.now.blocked).toBeNull()
    expect(res).toMatchObject({ same: true, ordersChanged: false })
  })
})

describe('loggedSplitBlock', () => {
  const merge = { kind: 'merge', ownerOn: OWNER_ON, providerOn: FRI, ratioNum: 2, ratioDen: 1 }
  const books = { kind: 'books', effectiveOn: OWNER_ON, ratioNum: 1, ratioDen: 10, fault: 'negative-shares' }
  const jump = { kind: 'jump', ratioNum: 2, ratioDen: 1, lastClose: '1000000', price: '505000' }
  const old = { kind: 'price-old-terms', effectiveOn: OWNER_ON, ratioNum: 2, ratioDen: 1, lastClose: '500000', price: '1000000' }

  test('reads the block of a row blocked by a split, the prices of a jump and of an old price back as bigints', () => {
    expect(loggedSplitBlock({ blocked: 'split-merge', splitBlock: merge })).toEqual(merge as never)
    expect(loggedSplitBlock({ blocked: 'split-books', splitBlock: books })).toEqual(books as never)
    expect(loggedSplitBlock({ blocked: 'split-jump', splitBlock: jump })).toEqual({ ...jump, lastClose: 1_000_000n, price: 505_000n } as never)
    expect(loggedSplitBlock({ blocked: 'price-old-terms', splitBlock: old })).toEqual({ ...old, lastClose: 500_000n, price: 1_000_000n } as never)
  })

  test.each([
    ['a row with no block', { blocked: 'split-merge' }],
    ['a block of another kind than the blocked state', { blocked: 'split-books', splitBlock: merge }],
    ['a jump with a price that is not digits', { blocked: 'split-jump', splitBlock: { ...jump, price: '5.05' } }],
    ['a jump with a price of 0', { blocked: 'split-jump', splitBlock: { ...jump, lastClose: '0' } }],
    ['a merge with a day that is not a string', { blocked: 'split-merge', splitBlock: { ...merge, ownerOn: 7 } }],
    ['a books block with a ratio that is not whole', { blocked: 'split-books', splitBlock: { ...books, ratioNum: 1.5 } }],
    ['an old price with no day', { blocked: 'price-old-terms', splitBlock: { ...old, effectiveOn: undefined } }],
    ['an old price under the name of a split block', { blocked: 'split-price-old-terms', splitBlock: old }],
    ['a state that is not an object', null],
  ])('%s holds none', (_name, state) => {
    expect(loggedSplitBlock(state)).toBeNull()
  })
})

describe('checkLog and the split block', () => {
  test('a row logged blocked split-merge (the 07:00 skipped row) checks same after the pair is kept apart', async () => {
    const restore = silence()
    try {
      const s = await holding()
      await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
      await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: FRI, numerator: 2, denominator: 1 }, [])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
      const row = s.f.ib.logs[0]!
      expect(await check(s, row)).toMatchObject({ same: true, fields: [], ordersChanged: false, now: { blocked: 'split-merge', orders: [] } })
      await s.f.repos.priceSplitRepo.keepApart('TQQQ', OWNER_ON)
      expect(await check(s, row)).toMatchObject({ same: true, fields: [], ordersChanged: false, now: { blocked: 'split-merge' } })
    } finally {
      restore()
    }
  })

  // No path writes a row blocked split-jump (a jump pauses the run and the paused row is planned with no stored reference), so the row is built by hand.
  test('a row logged blocked split-jump (built by hand) checks same after the hold is answered', async () => {
    const s = await holding()
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const ref = { ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' as const, pricedAt: null }
    const { parts, cycle, morning } = await ensureCycle(run, s.f.repos, IB_TODAY)
    const block = { kind: 'jump' as const, ratioNum: 2, ratioDen: 1, lastClose: 1_000_000n, price: 505_000n }
    const plan = planView({ run, cycle, morning, storedRef: ref, date: IB_TODAY, ...NO_ASSUMED, splitBlock: block, splitMismatches: [] })
    expect(plan.blocked).toBe('split-jump')
    await s.f.repos.ibDayLogRepo.insert(logRow('skipped', s.runId, cycle.seq, plan))
    const row = s.f.ib.logs[0]!
    expect(parts.corrections).toEqual([])
    await noneCorrection(s.f, s.runId, IB_TODAY)
    expect(await check(s, row)).toMatchObject({ same: true, fields: [], ordersChanged: false, now: { blocked: 'split-jump', splitBlock: block } })
  })

  test('a row logged before G2 (no splitBlock) checks as unblocked, whatever pair stands now', async () => {
    const s = await holding()
    expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    const { splitBlock: _dropped, splitMismatches: _m, ...state } = JSON.parse(s.f.ib.logs[0]!.stateJson)
    const row = { ...s.f.ib.logs[0]!, stateJson: JSON.stringify(state) }
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: FRI, numerator: 2, denominator: 1 }, [])
    const res = await check(s, row)
    expect(res.now).toMatchObject({ blocked: null, splitBlock: null })
    expect(res.now.orders.length).toBeGreaterThan(0)
  })
})
