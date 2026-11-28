import { describe, test, expect } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { logRow } from '../src/domain/ib/day-log'
import { checkLog } from '../src/domain/ib/log-check'
import { loadIbParts } from '../src/domain/ib/load'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { planView } from '../src/domain/ib/view'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence, type Fakes } from './ib-day-fixture'

// A run that started on Wednesday 2026-12-02, with the morning of 2026-12-08 already logged.
async function morningLogged() {
  const s = await ibDaySetup({}, { runs: 0 })
  const runId = await addIbRun(s.f, 'TQQQ', 'Tq', '2026-12-02')
  expect(await runIbMorning(s.deps, { last: false })).toMatchObject({ sent: 1 })
  return { ...s, runId, row: s.f.ib.logs[0]! }
}

async function check(f: Fakes, runId: number, row: IbDayLogRow) {
  const run = (await f.repos.ibRunRepo.get(runId))!
  return checkLog(row, await loadIbParts(run, f.repos), await f.repos.ibRefPriceRepo.get(run.ticker, row.tradeDate))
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

  test('the stored reference price of that day is used, so a later change of the logged one shows as ref.price', async () => {
    const { f, runId, row } = await morningLogged()
    f.ib.refs[0]!.price = 102_000n
    const res = await check(f, runId, row)
    expect(res.fields).toContainEqual({ field: 'ref.price', logged: '101000', now: '102000' })
  })

  test('with no reference price stored the logged one is kept', async () => {
    const { f, runId, row } = await morningLogged()
    f.ib.refs.length = 0
    const res = await check(f, runId, row)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
  })

  test('a row of cycle 1 is replayed in cycle 1 while cycle 2 is current', async () => {
    const s = await ibDaySetup({}, { runs: 0 })
    const { f } = s
    const runId = await addIbRun(f, 'TQQQ', 'Tq', '2026-12-02')
    await seedCloses(f, 'TQQQ', [['2026-12-02', 100_000n], ['2026-12-03', 100_000n], ['2026-12-04', 110_000n], ['2026-12-07', 110_000n]])
    const run = (await f.repos.ibRunRepo.get(runId))!
    const { cycle, morning } = await ensureCycle(run, f.repos, '2026-12-03')
    const ref = { ticker: 'TQQQ', tradeDate: '2026-12-03', price: 100_000n, source: 'premarket' as const }
    await f.repos.ibRefPriceRepo.insertIfAbsent(ref)
    await f.repos.ibDayLogRepo.insert(logRow('morning', runId, cycle.seq, planView({ run, cycle, morning, storedRef: ref })))
    await ibFill(f, runId, 'buy', 10, 100_000n, '2026-12-03')
    await ibFill(f, runId, 'sell', 10, 110_000n, '2026-12-04')
    await ensureCycle(run, f.repos, '2026-12-08')
    expect(f.ib.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, '2026-12-02'], [2, '2026-12-07']])
    const res = await check(f, runId, f.ib.logs[0]!)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.now).toMatchObject({ date: '2026-12-03', kind: 'first-buy', cashCents: 200_000 })
  })

  test('a paused row checks without throwing', async () => {
    const { f, deps, runId } = await ibDaySetup()
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    await f.repos.ibHoldRepo.insert({ runId, fromDate: IB_TODAY, toDate: null, reason: 'owner' })
    expect(await runIbMorning(deps, { last: false })).toMatchObject({ paused: 1 })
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
      expect(await runIbMorning(deps, { last: true })).toMatchObject({ skipped: 1 })
    } finally {
      restore()
    }
    const row = f.ib.logs[0]!
    expect(row.kind).toBe('skipped')
    const res = await check(f, runId, row)
    expect(res.now.orders).toEqual([])
    expect(typeof res.same).toBe('boolean')
  })

  test('a row that holds no state compares as empty values', async () => {
    const { f, runId } = await morningLogged()
    const bare: IbDayLogRow = { id: 99, runId, tradeDate: IB_TODAY, kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 1, createdAt: '' }
    const res = await check(f, runId, bare)
    expect(res.same).toBe(false)
    expect(res.fields).toContainEqual({ field: 'kind', logged: '', now: 'first-buy' })
    expect(res.ordersChanged).toBe(true)
  })
})
