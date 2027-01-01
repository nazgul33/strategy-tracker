import { describe, expect, test } from 'bun:test'
import { wire } from '../src/domain/ib/day-log'
import type { IbCancelBy, IbLogKind } from '../src/domain/ib/repo-types'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { A_DAY, A_TICKER, DAY_ORDERS, order } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { IB_TODAY, ibFill } from './ib-day-fixture'
import { pause, record, resume, type Day } from './ib-pause-fixture'
import { fixedDay, insertLogRow, insertSentDay } from './ib-plan-fixture'

const NOW = '2026-12-10T15:00:00Z'
const D1 = '2026-12-07'
const D2 = '2026-12-08'
const D3 = '2026-12-09'

const logAt = (s: IbSetup, runId: number, day: string, kind: IbLogKind, hhmm: string, state: Record<string, unknown>) => insertLogRow(s.f.repos, {
  runId, tradeDate: day, kind, engineVersion: 4, ordersJson: '[]', explainJson: '[]', at: nyAt(day, hhmm), stateJson: wire(state),
})

/** Cycle 1 from D1 (a buy of 9 on D1, a sell-out on D2, which ends it) and cycle 2 from D3; rows on D1 (morning, resend), D2 and D3. */
async function twoCycles() {
  const s = await ibSetup(NOW)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, D1)
  await seedIbFill(s, id, 'buy', 9, 110_000n, D1)
  await seedIbFill(s, id, 'sell', 9, 120_000n, D2)
  await s.req('GET', `/api/ib/runs/${id}`)
  const ids = {
    morning: await logAt(s, id, D1, 'morning', '04:30', { kind: 'first-buy', reverseDay: 0, t: '0.000', lastClose: 109_000n, cycleSeq: 1 }),
    resend: await logAt(s, id, D1, 'resend', '11:00', { kind: 'first-buy', reverseDay: 0, t: '0.000', lastClose: 109_000n, cycleSeq: 1 }),
    d2: await logAt(s, id, D2, 'morning', '04:30', { kind: 'reverse', reverseDay: 4, t: '10.001', lastClose: 111_000n, cycleSeq: 1 }),
    d3: await logAt(s, id, D3, 'morning', '04:30', { kind: 'first-buy', reverseDay: 0, t: '9.412', lastClose: 120_000n, cycleSeq: 2 }),
  }
  return { s, id, ids }
}

describe('GET /api/ib/runs/:id/cycles', () => {
  test('adds days, highestT and reverseDays; newest first', async () => {
    const { s, id } = await twoCycles()
    const res = await s.req('GET', `/api/ib/runs/${id}/cycles`)
    expect(res.status).toBe(200)
    expect(res.body.map((c: any) => [c.seq, c.days, c.highestT, c.reverseDays])).toEqual([[2, 1, '9.412', 0], [1, 2, '10.001', 1]])
    expect(res.body[1]).toMatchObject({ seq: 1, startDate: D1, endDate: D2, ended: true, realizedCents: 900 })
  })
})

describe('GET /api/ib/runs/:id/cycles/:seq/days', () => {
  test('10 newest first, then offset 10 the next ones, total the cycle\'s days; an offset past total answers none', async () => {
    const s = await ibSetup(NOW)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-11-02')
    const dates = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17']
    for (const d of dates) await logAt(s, id, d, 'morning', '04:30', { kind: 'first-half', cycleSeq: 1 })
    const first = await s.req('GET', `/api/ib/runs/${id}/cycles/1/days`)
    expect(first.status).toBe(200)
    expect(first.body.total).toBe(12)
    expect(first.body.days.map((d: any) => d.date)).toEqual([...dates].reverse().slice(0, 10))
    const next = await s.req('GET', `/api/ib/runs/${id}/cycles/1/days?offset=10&limit=10`)
    expect(next.body.days.map((d: any) => d.date)).toEqual(['2026-11-03', '2026-11-02'])
    expect(next.body.total).toBe(12)
    expect(await s.req('GET', `/api/ib/runs/${id}/cycles/1/days?offset=50`)).toEqual({ status: 200, body: { days: [], total: 12 } })
    expect((await s.req('GET', `/api/ib/runs/${id}/cycles/1/days?limit=100`)).body.days).toHaveLength(12)
  })

  test('limit 0, 101, -1, 1.5 answer 400 invalid limit; offset -1 and x 400 invalid offset; seq 9 and x 404', async () => {
    const { s, id } = await twoCycles()
    for (const limit of ['0', '101', '-1', '1.5']) {
      expect(await s.req('GET', `/api/ib/runs/${id}/cycles/1/days?limit=${limit}`)).toEqual({ status: 400, body: { error: 'invalid limit' } })
    }
    for (const offset of ['-1', 'x']) {
      expect(await s.req('GET', `/api/ib/runs/${id}/cycles/1/days?offset=${offset}`)).toEqual({ status: 400, body: { error: 'invalid offset' } })
    }
    for (const seq of ['9', 'x', '0']) {
      expect(await s.req('GET', `/api/ib/runs/${id}/cycles/${seq}/days`)).toEqual({ status: 404, body: { error: 'not found' } })
    }
    expect(await s.req('GET', '/api/ib/runs/99999/cycles/1/days')).toEqual({ status: 404, body: { error: 'not found' } })
  })

  test('a day\'s sent times are ISO instants: the moments its parts were fixed; a resend adds none', async () => {
    const { s, id } = await twoCycles()
    const day = (await s.req('GET', `/api/ib/runs/${id}/cycles/1/days`)).body.days.find((d: any) => d.date === D1)
    const at = '2026-12-07T09:30:00.000Z'
    expect(day.sent).toEqual([{ part: 'limit', at, price: null, source: null }, { part: 'close', at, price: null, source: null }])
    expect(day).toMatchObject({ cycleSeq: 1, headKind: 'resend', kind: 'first-buy', t: '0.000', cancelled: false })
  })

  test('an ended cycle\'s days read their parts and their cancel marks', async () => {
    const s = await ibSetup(NOW)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    const first = '2026-12-04'
    startCycleOn(s, id, first)
    await seedIbFill(s, id, 'buy', 9, 110_000n, first)
    await seedIbFill(s, id, 'sell', 9, 120_000n, D1)
    await s.req('GET', `/api/ib/runs/${id}`)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    for (const tradeDate of [first, D1]) await insertSentDay(s.f.repos, { runId: id, tradeDate, orders: [] })
    await s.f.repos.ibDayCancelRepo.put(id, first, { cause: 'pause' })
    const { days } = (await s.req('GET', `/api/ib/runs/${id}/cycles/1/days`)).body
    expect(days.map((d: any) => d.date)).toEqual([D1, first])
    expect(days[0]).toMatchObject({ cancelled: false, sent: [{ part: 'limit' }, { part: 'close' }] })
    expect(days[1]).toMatchObject({ cancelled: true })
  })

  test('an ended cycle\'s days answer the same after the stored prices are rewritten', async () => {
    const { s, id } = await twoCycles()
    for (const [d, c] of [[D1, 110_000n], [D2, 120_000n], [D3, 121_000n]] as const) await seedClose(s, 'TQQQ', d, c)
    const before = await s.req('GET', `/api/ib/runs/${id}/cycles/1/days`)
    await s.f.repos.priceHistoryRepo.upsertMany([D1, D2, D3].map((d, i) => ({ ticker: 'TQQQ', tradeDate: d, close: [55_000n, 60_000n, 60_500n][i]! })))
    const after = await s.req('GET', `/api/ib/runs/${id}/cycles/1/days`)
    expect(after).toEqual(before)
    expect(before.body.days.map((d: any) => [d.date, d.close])).toEqual([[D2, '120000'], [D1, '111000']])
  })
})

describe('GET /api/ib/runs/:id/cycles/:seq/days/:date', () => {
  test('rows ascending with ISO at, headId, fills; checkable false for a row of an ended cycle', async () => {
    const { s, id, ids } = await twoCycles()
    const res = await s.req('GET', `/api/ib/runs/${id}/cycles/1/days/${D1}`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ date: D1, cycleSeq: 1, headId: ids.resend, open: false, assumed: null, notCountedYet: false })
    expect(res.body.rows.map((r: any) => [r.id, r.kind, r.at, r.checkable])).toEqual([
      [ids.morning, 'morning', '2026-12-07T09:30:00.000Z', false], [ids.resend, 'resend', '2026-12-07T16:00:00.000Z', false],
    ])
    expect(res.body.fills).toHaveLength(1)
    expect(res.body.fills[0]).toMatchObject({ side: 'buy', shares: 9, price: '110000', cycleSeq: 1 })
  })

  test('a day with fills and no row: rows [], headId null', async () => {
    const s = await ibSetup(NOW)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 5, 110_000n, '2026-12-02')
    const res = await s.req('GET', `/api/ib/runs/${id}/cycles/1/days/2026-12-02`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ date: '2026-12-02', rows: [], headId: null, assumed: null, open: false, notCountedYet: false })
    expect(res.body.fills).toMatchObject([{ side: 'buy', shares: 5, filledOn: '2026-12-02' }])
  })

  test('a date that is not a real day and a malformed seq answer 404 with no repository read', async () => {
    const { s, id } = await twoCycles()
    const calls: string[] = []
    const { ibRunRepo, ibDayLogRepo } = s.f.repos
    const run = ibRunRepo.get.bind(ibRunRepo)
    const light = ibDayLogRepo.listLight.bind(ibDayLogRepo)
    const forDate = ibDayLogRepo.listForDate.bind(ibDayLogRepo)
    ibRunRepo.get = async (rid) => { calls.push('run'); return run(rid) }
    ibDayLogRepo.listLight = async (rid) => { calls.push('light'); return light(rid) }
    ibDayLogRepo.listForDate = async (rid, d) => { calls.push('date'); return forDate(rid, d) }
    for (const path of [`cycles/1/days/2026-02-30`, `cycles/x/days/${D1}`, 'cycles/0/days', 'cycles/x/days']) {
      expect(await s.req('GET', `/api/ib/runs/${id}/${path}`)).toEqual({ status: 404, body: { error: 'not found' } })
    }
    expect(calls).toEqual([])
    expect((await s.req('GET', `/api/ib/runs/${id}/cycles/1/days/${D1}`)).status).toBe(200)
    expect(calls).toContain('date')
  })

  test('2026-02-30 answers 404 before any read; a date with no row and no fill 404; another run\'s day 404', async () => {
    const { s, id } = await twoCycles()
    const notFound = { status: 404, body: { error: 'not found' } }
    expect(await s.req('GET', `/api/ib/runs/${id}/cycles/1/days/2026-02-30`)).toEqual(notFound)
    expect(await s.req('GET', `/api/ib/runs/${id}/cycles/1/days/2026-11-02`)).toEqual(notFound)
    expect(await s.req('GET', `/api/ib/runs/${id}/cycles/9/days/${D1}`)).toEqual(notFound)
    expect(await s.req('GET', `/api/ib/runs/${id}/cycles/2/days/${D1}`)).toEqual(notFound)
    expect(await s.req('GET', `/api/ib/runs/99999/cycles/1/days/${D1}`)).toEqual(notFound)
    const other = await newIbRun(s, { name: 'other' })
    expect(await s.req('GET', `/api/ib/runs/${other}/cycles/1/days/${D1}`)).toEqual(notFound)
  })
})

/** The close of `IB_TODAY` with a high, on the basis `half` says, and the clock past that day's close: its orders are judged. */
async function evening(d: Day, half: boolean) {
  d.at('18:00')
  const [close, high] = half ? [50_000n, 100_000n] : [100_000n, 200_000n]
  await d.f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate: IB_TODAY, close, high })
}
const todayRow = async (d: Day) => (await d.req('GET', `/api/ib/runs/${d.runId}/cycles/1/days`)).body.days.find((x: any) => x.date === IB_TODAY)
const todayDetail = async (d: Day) => (await d.req('GET', `/api/ib/runs/${d.runId}/cycles/1/days/${IB_TODAY}`)).body
const SENT = ['limit', 'close'].map((part) => ({ part, at: '2026-12-08T09:30:00.000Z', price: '101000', source: 'premarket' }))

const CANCELS: [string, IbCancelBy, (d: Day) => Promise<void>][] = [
  ['a split', { cause: 'split', splitOn: IB_TODAY }, async (d) => {
    await record(d.f)
    await cancelForSplit(d.after, { ticker: 'TQQQ', effectiveOn: IB_TODAY }, 'a recorded split')
  }],
  ["the owner's pause", { cause: 'pause' }, async (d) => {
    d.at('11:00')
    expect((await pause(d)).status).toBe(200)
    d.at('11:05')
    expect((await resume(d)).status).toBe(200)
  }],
]

describe('a cancelled day in the cycle view', () => {
  test('the close and high used here would fill the day\'s buys and reach its take-profit', async () => {
    for (const half of [false, true]) {
      const d = await fixedDay()
      if (half) await record(d.f)
      await evening(d, half)
      const day = await todayRow(d)
      expect(day.cancelled).toBe(false)
      expect(day.filled.assumed.bought).toBeGreaterThan(0)
      expect(day.filled.assumed.takeProfit).not.toBeNull()
    }
  })

  test.each(CANCELS)('cancelled by %s: the row says sent and cancelled with nothing assumed, the detail names the cause, a booked fill shows', async (_, by, cancel) => {
    const d = await fixedDay()
    await cancel(d)
    await evening(d, by.cause === 'split')
    const day = await todayRow(d)
    expect(day).toMatchObject({ cancelled: true, headKind: 'morning', sent: SENT, shares: by.cause === 'split' ? 20 : 10, cashCents: 190_000 })
    expect(day.filled).toEqual({ booked: null, assumed: null, flag: null, early: null, notCountedYet: false, orderDay: false })

    const detail = await todayDetail(d)
    expect(detail.fixed).toMatchObject({ date: IB_TODAY, differs: [], cancelled: by })
    expect(detail.fixed.parts.map((p: any) => p.part)).toEqual(['limit', 'close'])
    expect(detail.rows.map((r: any) => r.kind)).toEqual(['morning', 'cancelled'])
    expect([detail.headId, detail.assumed, detail.open]).toEqual([detail.rows[0].id, null, false])

    await ibFill(d.f, d.runId, 'sell', 2, 113_500n, IB_TODAY)
    expect((await todayRow(d)).filled).toEqual({ booked: { bought: 0, sold: 2 }, assumed: null, flag: null, early: null, notCountedYet: false, orderDay: false })
    expect((await todayDetail(d)).fills).toMatchObject([{ side: 'sell', shares: 2, filledOn: IB_TODAY }])
  })

  test('cancelled on the order day itself: no orders out', async () => {
    const d = await fixedDay()
    expect((await todayRow(d)).filled.orderDay).toBe(true)
    d.at('11:00')
    await pause(d)
    expect(await todayRow(d)).toMatchObject({ cancelled: true, filled: { orderDay: false } })
  })
})

describe('a day sent before the stored plan, re-sent at 10:12', () => {
  const OTHER = [order('buy', 'loc', 'main', 300_000n, 10), ...DAY_ORDERS.slice(1)]

  test.each([['other close orders', OTHER, false], ['the same orders', DAY_ORDERS, true]] as const)('with %s: sent from the backfilled parts, the two rows listed', async (_, again, same) => {
    const s = await assumedHttp()
    await s.hold(100)
    await candlesKit(s.f, s.runId, A_TICKER).oldDayAt(A_DAY, ['04:30', DAY_ORDERS], ['10:12', again])
    const day = (await s.req('GET', `/api/ib/runs/${s.runId}/cycles/1/days`)).body.days.find((x: any) => x.date === A_DAY)
    const at = (hhmm: string) => new Date(nyAt(A_DAY, hhmm) * 1000).toISOString()
    expect(day.sent).toEqual([{ part: 'limit', at: at('04:30'), price: null, source: null }, { part: 'close', at: at('10:12'), price: null, source: null }])
    const { rows } = (await s.req('GET', `/api/ib/runs/${s.runId}/cycles/1/days/${A_DAY}`)).body
    expect(rows.map((r: any) => r.kind)).toEqual(['morning', 'resend'])
    expect(JSON.stringify(rows[0].orders) === JSON.stringify(rows[1].orders)).toBe(same)
  })
})
