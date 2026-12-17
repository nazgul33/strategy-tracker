import { describe, test, expect } from 'bun:test'
import { planDto } from '../src/domain/ib/day-log'
import { checkLog } from '../src/domain/ib/log-check'
import { loadIbParts } from '../src/domain/ib/load'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence, type Fakes } from './ib-day-fixture'

// A run that started on Wednesday 2026-12-02, with the morning of 2026-12-08 already logged.
async function morningLogged() {
  const s = await ibDaySetup({}, { runs: 0 })
  const runId = await addIbRun(s.f, 'TQQQ', 'Tq', '2026-12-02')
  expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ sent: 1 })
  return { ...s, runId, row: s.f.ib.logs[0]! }
}

async function check(f: Fakes, runId: number, row: IbDayLogRow) {
  const run = (await f.repos.ibRunRepo.get(runId))!
  return checkLog(row, await loadIbParts(run, f.repos, IB_TODAY))
}

describe('checkLog', () => {
  test('a morning row checked at once is the same', async () => {
    const { f, runId, row } = await morningLogged()
    const res = await check(f, runId, row)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.now).toMatchObject({ date: IB_TODAY, kind: 'first-buy', provisional: false })
  })

  test('Review Focus 2: a fill added later changes shares and cash; the stored row is not touched', async () => {
    const { f, runId, row } = await morningLogged()
    const frozen = JSON.stringify(f.ib.logs)
    await ibFill(f, runId, 'buy', 10, 100_000n, '2026-12-04')
    const res = await check(f, runId, row)
    expect(res.same).toBe(false)
    expect(res.fields).toContainEqual({ field: 'shares', logged: '0', now: '10' })
    expect(res.fields).toContainEqual({ field: 'cashCents', logged: '200000', now: '190000' })
    expect(res.fields.map((x) => x.field)).toContain('kind')
    expect(res.ordersChanged).toBe(true)
    expect(res.now).toMatchObject({ shares: 10, cashCents: 190_000 })
    expect(JSON.stringify(f.ib.logs)).toBe(frozen)
    expect(f.ib.logs).toHaveLength(1)
  })

  test('a changed stored close is listed as lastClose', async () => {
    const { f, runId, row } = await morningLogged()
    await seedCloses(f, 'TQQQ', [['2026-12-07', 105_000n]])
    const res = await check(f, runId, row)
    expect(res.same).toBe(false)
    expect(res.fields).toContainEqual({ field: 'lastClose', logged: '100000', now: '105000' })
    expect(res.fields.map((x) => x.field)).not.toContain('shares')
  })

  test('a reference stored after the row is not read: the row checks against its own price', async () => {
    const { f, runId, row } = await morningLogged()
    f.ib.refs[0]!.price = 102_000n
    const res = await check(f, runId, row)
    expect(res.same).toBe(true)
    expect(res.fields).toEqual([])
  })

  test('with no reference price stored the logged one is kept', async () => {
    const { f, runId, row } = await morningLogged()
    f.ib.refs.length = 0
    const res = await check(f, runId, row)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
  })

  test('a row logged while the cycle waits on an assumed split reads unsettled again, with that split', async () => {
    // 10 shares bought on 2026-12-02, a 2-for-1 split recorded for 12-03 and not answered, 20 shares sold on 12-04.
    const { f, deps, runId } = await ibDaySetup()
    f.ib.cycles[0]!.startDate = '2026-12-02'
    await ibFill(f, runId, 'buy', 10, 1_000_000n, '2026-12-02')
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 }, [])
    await ibFill(f, runId, 'sell', 20, 600_000n, '2026-12-04')
    const restore = silence()
    try {
      expect(await runIbMorning(deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
    } finally {
      restore()
    }
    const row = f.ib.logs[0]!
    const logged = JSON.parse(row.stateJson)
    expect(logged).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended' })
    expect(logged.assumedSplits).toHaveLength(1)
    const res = await check(f, runId, row)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.now.blocked).toBe('unsettled')
    expect(planDto(res.now).assumedSplits).toEqual(logged.assumedSplits)
  })

  test('a day settled differently from its assumption shows as a difference in a later row', async () => {
    // Monday's orders were sent and never booked: its close of $10.50 fills the buy of 9. Tuesday's orders are computed on that.
    const { f, deps, runId } = await ibDaySetup()
    const kit = assumedKit(f, runId)
    await kit.sent(IB_PREV, [order('buy', 'loc', 'main', 110_000n, 9)])
    await kit.close(IB_PREV, 105_000n)
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
    const row = f.ib.logs.at(-1)!
    const logged = JSON.parse(row.stateJson)
    expect(logged).toMatchObject({ shares: 9, kind: 'first-half', notCountedYet: null })
    expect(logged.assumedDays).toMatchObject([{ date: IB_PREV, close: '105000', flag: null, open: true, rows: [{ kind: 'main', outcome: 'filled', fillPrice: '105000' }] }])
    expect(JSON.parse(row.explainJson).slice(0, 3).map((x: { code: string }) => x.code)).toEqual(['assumed-day', 'assumed-fill', 'mode'])
    const same = await check(f, runId, row)
    expect(same).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(planDto(same.now).assumedDays.map(({ book: _b, ...d }) => d)).toEqual(logged.assumedDays)

    // The owner books what really filled on Monday: 5 shares. The day is settled, and Tuesday's row no longer agrees.
    const frozen = JSON.stringify(f.ib.logs)
    await ibFill(f, runId, 'buy', 5, 104_000n, IB_PREV)
    const res = await check(f, runId, row)
    expect(res.same).toBe(false)
    expect(res.fields).toContainEqual({ field: 'shares', logged: '9', now: '5' })
    expect(res.fields).toContainEqual({ field: 'avg', logged: '105000', now: '104000' })
    expect(res.ordersChanged).toBe(true)
    expect(res.now).toMatchObject({ shares: 5, assumedDays: [], notCountedYet: null })
    expect(res.now.explain[0]!.code).toBe('mode')
    expect(JSON.stringify(f.ib.logs)).toBe(frozen)
  })

  test('an ended cycle that waits on no split still reads as short of funds', async () => {
    // Bought at 1999.99 and sold at 0.0001 on 2026-12-03: one cent is left, too little for a next cycle.
    const { f, deps, runId } = await ibDaySetup()
    f.ib.cycles[0]!.startDate = '2026-12-02'
    await ibFill(f, runId, 'buy', 1, 19_999_900n, '2026-12-03')
    await ibFill(f, runId, 'sell', 1, 1n, '2026-12-03')
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ skipped: 1 })
    const row = f.ib.logs[0]!
    expect(JSON.parse(row.stateJson)).toMatchObject({ blocked: 'no-funds', kind: 'cycle-ended' })
    const res = await check(f, runId, row)
    expect(res.now).toMatchObject({ blocked: 'no-funds', assumedSplits: [] })
  })

  test('a paused row checks without throwing', async () => {
    const { f, deps, runId } = await ibDaySetup()
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    await f.repos.ibHoldRepo.insert({ runId, fromDate: IB_TODAY, toDate: null, reason: 'owner' })
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ paused: 1 })
    const row = f.ib.logs[0]!
    expect(row.kind).toBe('paused')
    const res = await check(f, runId, row)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.now).toMatchObject({ blocked: 'paused', orders: [] })
  })

  test('a skipped row checks without throwing', async () => {
    const { f, deps, runId } = await ibDaySetup({}, { close: 'throw' })
    const restore = silence()
    try {
      expect(await runIbMorning(deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
    } finally {
      restore()
    }
    const row = f.ib.logs[0]!
    expect(row.kind).toBe('skipped')
    const res = await check(f, runId, row)
    expect(res.now.orders).toEqual([])
    expect(typeof res.same).toBe('boolean')
  })

  test("the plan of now lists only the assumed splits dated on or before the row's day", async () => {
    const { f, runId, row } = await morningLogged() // the row of 2026-12-08
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-07', numerator: 2, denominator: 1 }, [])
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-09', numerator: 2, denominator: 1 }, [])
    const run = (await f.repos.ibRunRepo.get(runId))!
    const res = checkLog(row, await loadIbParts(run, f.repos, '2026-12-09'))
    expect(res.now.assumedSplits.map((s) => s.effectiveOn)).toEqual(['2026-12-07'])
  })

  test('a row that holds no state compares as empty values', async () => {
    const { f, runId } = await morningLogged()
    const bare: IbDayLogRow = { id: 99, runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 1, createdAt: '', delivery: null }
    const res = await check(f, runId, bare)
    expect(res.same).toBe(false)
    expect(res.fields).toContainEqual({ field: 'kind', logged: '', now: 'first-buy' })
    expect(res.ordersChanged).toBe(true)
  })
})
