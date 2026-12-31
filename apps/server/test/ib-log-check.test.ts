import { describe, test, expect } from 'bun:test'
import { logContextOf, logDto, planDto } from '../src/domain/ib/day-log'
import { checkLog } from '../src/domain/ib/log-check'
import { lightFields } from '../src/domain/ib/log-light'
import { loadIbParts } from '../src/domain/ib/load'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { patchIbSettings } from '../src/domain/ib/runs'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence, type Fakes } from './ib-day-fixture'
import { holdingDay, insertLimitOnly, stateOfDay } from './ib-plan-fixture'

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

// A row logged before G1 (83c8643): the reference was yesterday's close, and the engine warned `ref-fallback`.
async function oldRow() {
  const s = await ibDaySetup({}, { runs: 0 })
  const runId = await addIbRun(s.f, 'TQQQ', 'Tq', '2026-12-02')
  expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ sent: 1 })
  const sent = s.f.ib.logs[0]!
  const state = JSON.parse(sent.stateJson)
  const old: IbDayLogRow = {
    ...sent, stateJson: JSON.stringify({ ...state, ref: { ...state.ref, source: 'last-close' }, warnings: [...state.warnings, 'ref-fallback'] }),
  }
  return { ...s, runId, sent, old }
}

describe('checkLog', () => {
  test('a morning row is the same when checked at once, and against its own price when the stored reference changed since', async () => {
    const { f, runId, row } = await morningLogged()
    const res = await check(f, runId, row)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.now).toMatchObject({ date: IB_TODAY, kind: 'first-buy', provisional: false })
    f.ib.refs[0]!.price = 102_000n
    expect(await check(f, runId, row)).toMatchObject({ same: true, fields: [] })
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
    const bare: IbDayLogRow = { id: 99, runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 1, createdAt: '', delivery: null, parts: null }
    const res = await check(f, runId, bare)
    expect(res.same).toBe(false)
    expect(res.fields).toContainEqual({ field: 'kind', logged: '', now: 'first-buy' })
    expect(res.ordersChanged).toBe(true)
  })

  test('a row that waited only for a close: the plan of now carries that close, as the row does', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      s.f.ib.cycles[0]!.startDate = '2026-12-02'
      await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
      await assumedKit(s.f, s.runId).sent(IB_PREV, [order('buy', 'loc', 'main', 950_000n, 2), order('sell', 'limit', 'take-profit', 1_050_000n, 10)])
      await s.f.repos.ibFillRepo.insert({ runId: s.runId, side: 'sell', shares: 10, price: 1_050_000n, fee: 0, filledOn: IB_PREV, source: 'manual', orderKind: 'take-profit', orderPrice: null })
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n]])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ skipped: 1 })
      const row = s.f.ib.logs.find((l) => l.kind === 'skipped')!
      expect(JSON.parse(row.stateJson)).toMatchObject({ blocked: 'unsettled', waitingClose: IB_PREV })

      const run = (await s.f.repos.ibRunRepo.get(s.runId))!
      const res = checkLog(row, await loadIbParts(run, s.f.repos, IB_TODAY))
      expect(res.now).toMatchObject({ blocked: 'unsettled', waitingClose: IB_PREV })
    } finally {
      restore()
    }
  })

  test('a row of before G1 (ref.source last-close, warnings ref-fallback) reads as before in the cycle view and checks as the row sent with the stored price', async () => {
    const { f, runId, sent, old } = await oldRow()
    const run = (await f.repos.ibRunRepo.get(runId))!
    const parts = await loadIbParts(run, f.repos, IB_TODAY)
    const dto = logDto(old, logContextOf(parts))
    expect(dto.state).toMatchObject({ ref: { price: JSON.parse(sent.stateJson).ref.price, source: 'last-close' } })
    expect((dto.state as { warnings: string[] }).warnings).toContain('ref-fallback')
    expect(lightFields({ kind: 'first-buy', reverseDay: 0, t: '0.000', refPrice: '100000', refSource: 'last-close', lastClose: '100000' })).toMatchObject({ refPrice: 100_000n, refSource: 'last-close' })
    expect(dto.checkable).toBe(true)
    const now = checkLog(sent, parts)
    const then = checkLog(old, parts)
    expect(then).toMatchObject({ same: now.same, fields: now.fields, ordersChanged: now.ordersChanged })
    expect(then).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(then.now.ref?.price).toBe(now.now.ref?.price)
    expect(then.now.orders).toEqual(now.now.orders)
  })

  test('the check of a row that carried one part compares that part', async () => {
    const { f, runId, run, plans } = await holdingDay()
    await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [order('sell', 'limit', 'take-profit', 115_000n, 8)], state: await stateOfDay(run, plans) })
    await patchIbSettings(runId, { ladderMaxRows: 2 }, plans)
    const row = f.ib.logs[0]!
    const parts = await loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, IB_TODAY)
    expect(row.parts).toBe('limit')
    expect(checkLog(row, parts)).toMatchObject({ same: true, ordersChanged: false })
    // The same row read as having carried the close part, or both, differs.
    for (const carried of ['close', 'both', null] as const) expect(checkLog({ ...row, parts: carried }, parts)).toMatchObject({ ordersChanged: true })
  })

  test('a row on a regular-session price replays on it', async () => {
    const at1012 = nyInstant(IB_TODAY, '10:12')
    const s = await holdingDay({ premarket: null, fetchPriceOfToday: async () => ({ price: 99_000n, at: at1012, session: 'regular' as const }) })
    s.at('10:12')
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
    const row = s.f.ib.logs[0]!
    const parts = await loadIbParts((await s.f.repos.ibRunRepo.get(s.runId))!, s.f.repos, IB_TODAY)
    expect(checkLog(row, parts)).toMatchObject({ same: true, now: { ref: { price: 99_000n, source: 'regular' } } })
  })
})
