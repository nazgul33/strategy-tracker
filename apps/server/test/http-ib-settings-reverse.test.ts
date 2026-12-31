import { describe, expect, test } from 'bun:test'
import { logRow } from '../src/domain/ib/day-log'
import { loadIbDetail } from '../src/domain/ib/runs'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'
import { nyNow } from './ny-now-fixture'
import { insertLogRow } from './ib-plan-fixture'

const DAY = '2026-12-08'
const NEXT = '2026-12-09'
const AM = '2026-12-08T10:00:00Z' // 05:00 New York
const NEXT_AM = '2026-12-09T10:00:00Z'

// N 20, pool 2000.00: 175 shares at 10.00 booked on 12-07 are T 17.5, second-half with the default 19.0 and reverse above 17.4.
async function seeded(o: { sent?: boolean } = {}) {
  const s = await ibSetup(AM)
  const id = await newIbRun(s, { costPpm: 0, splits: 20 })
  startCycleOn(s, id, '2026-12-07')
  await seedIbFill(s, id, 'buy', 175, 100_000n, '2026-12-07')
  await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 100_000n, source: 'premarket' })
  if (o.sent !== false) await sentAtMorning(s, id)
  return { s, id }
}

/** The 04:30 pass's row for the run as it stands: the domain plan's own state and orders, so that the log check can say it is the same. */
async function sentAtMorning(s: IbSetup, id: number): Promise<void> {
  const run = (await s.f.repos.ibRunRepo.get(id))!
  const { plan, cycle } = await loadIbDetail(run, { repos: s.f.repos, now: nyNow(DAY, '04:30') })
  expect(plan).toMatchObject({ kind: 'second-half', provisional: false, blocked: null })
  await insertLogRow(s.f.repos, logRow('morning', id, cycle.seq, plan))
}

const bodyOf = async (s: IbSetup, id: number, over: Record<string, unknown> = {}) => {
  const { run } = (await s.req('GET', `/api/ib/runs/${id}`)).body
  return { ...run.settings, costPpm: run.costPpm, ...over }
}
const planOf = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
const rows = (s: IbSetup) => s.f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths])

describe('POST /api/ib/runs/:id/settings/check', () => {
  test('answers the flip; 400 invalid reverseAboveTenths for 200; 404 for no run', async () => {
    const { s, id } = await seeded()
    expect(await s.req('POST', `/api/ib/runs/${id}/settings/check`, await bodyOf(s, id, { reverseAboveTenths: 174 })))
      .toEqual({ status: 200, body: { flip: 'enters', deferrable: true, date: DAY, t: '17.500', reverseDay: 1, aboveTenths: 174 } })
    expect(await s.req('POST', `/api/ib/runs/${id}/settings/check`, await bodyOf(s, id, { reverseAboveTenths: 175 })))
      .toMatchObject({ status: 200, body: { flip: null } })
    expect(await s.req('POST', `/api/ib/runs/${id}/settings/check`, await bodyOf(s, id, { reverseAboveTenths: 200 })))
      .toEqual({ status: 400, body: { error: 'invalid reverseAboveTenths' } })
    expect(await s.req('POST', '/api/ib/runs/9999/settings/check', await bodyOf(s, id))).toEqual({ status: 404, body: { error: 'not found' } })
    expect(s.f.ib.reverseChanges).toEqual([])
    expect(s.f.sent).toEqual([])
  })
})

describe('POST /api/ib/runs/:id/settings with reverseFrom', () => {
  test('"now": 200 { resent: true }, one resend row, one message with the replace line and "because T went above 17.4"', async () => {
    const { s, id } = await seeded()
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174, reverseFrom: 'now' })))
      .toEqual({ status: 200, body: { resent: true, delivered: true } })
    expect(rows(s)).toEqual([[DAY, 174]])
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['morning', DAY], ['resend', DAY]])
    expect(JSON.parse(s.f.ib.logs[1]!.stateJson)).toMatchObject({ kind: 'reverse', reverseAboveTenths: 174 })
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text).toContain('These replace the orders sent earlier today.')
    expect(s.f.sent[0]!.text).toContain('because T went above 17.4')
    expect(await planOf(s, id)).toMatchObject({ plan: { kind: 'reverse' }, sent: 'same' })
  })

  test('"now" and no orders sent today: 200 { resent: false }, no row, no message; the page shows the orders as not sent', async () => {
    const { s, id } = await seeded({ sent: false })
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174, reverseFrom: 'now' })))
      .toEqual({ status: 200, body: { resent: false, delivered: false } })
    expect(rows(s)).toEqual([[DAY, 174]])
    expect(s.f.ib.logs).toEqual([])
    expect(s.f.sent).toEqual([])
    expect(await planOf(s, id)).toMatchObject({ plan: { kind: 'reverse' }, sent: 'none' })
  })

  test('"next": 204, nothing sent, the page\'s plan is still second-half; the next morning\'s plan is reverse', async () => {
    const { s, id } = await seeded()
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174, reverseFrom: 'next' })))
      .toEqual({ status: 204, body: null })
    expect(rows(s)).toEqual([[NEXT, 174]])
    expect(s.f.ib.logs).toHaveLength(1)
    expect(s.f.sent).toEqual([])
    expect(await planOf(s, id)).toMatchObject({ plan: { kind: 'second-half' }, sent: 'same' })
    await seedClose(s, 'TQQQ', DAY, 50_000n) // no sell of 12-08 fills, so the shares stay at 175 or more
    s.setNow(NEXT_AM)
    expect(await planOf(s, id)).toMatchObject({ plan: { date: NEXT, kind: 'reverse', reverseAboveTenths: 174 } })
  })

  test('absent: 204 and the change dated the order day, nothing sent', async () => {
    const { s, id } = await seeded()
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174 }))).toEqual({ status: 204, body: null })
    expect(rows(s)).toEqual([[DAY, 174]])
    expect(s.f.sent).toEqual([])
    expect(await planOf(s, id)).toMatchObject({ plan: { kind: 'reverse' }, sent: 'differs' })
  })

  test('a paused run saved with "now": 200 { resent: false }, nothing sent, the change dated the order day', async () => {
    const { s, id } = await seeded({ sent: false })
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174, reverseFrom: 'now' })))
      .toEqual({ status: 200, body: { resent: false, delivered: false } })
    expect(rows(s)).toEqual([[DAY, 174]])
    expect(s.f.ib.logs).toEqual([])
    expect(s.f.sent).toEqual([])
  })

  test('a paused run saved with "next": 204, the change dated the order day, not the next trading day', async () => {
    const { s, id } = await seeded({ sent: false })
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174, reverseFrom: 'next' })))
      .toEqual({ status: 204, body: null })
    expect(rows(s)).toEqual([[DAY, 174]])
    expect(s.f.sent).toEqual([])
  })

  test('an active run whose plan is blocked (the calendar expects a split): "now" and "next" are read as the order day, nothing sent', async () => {
    for (const reverseFrom of ['now', 'next']) {
      const { s, id } = await seeded({ sent: false })
      s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: DAY }])
      expect(await planOf(s, id)).toMatchObject({ plan: { blocked: 'split-expected' } })
      expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174, reverseFrom })))
        .toEqual(reverseFrom === 'now' ? { status: 200, body: { resent: false, delivered: false } } : { status: 204, body: null })
      expect(rows(s)).toEqual([[DAY, 174]])
      expect(s.f.ib.logs).toEqual([])
      expect(s.f.sent).toEqual([])
    }
  })

  test('"later": 400 invalid reverseFrom, nothing written; so is null', async () => {
    const { s, id } = await seeded()
    for (const reverseFrom of ['later', null, 1]) {
      expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174, reverseFrom })))
        .toEqual({ status: 400, body: { error: 'invalid reverseFrom' } })
    }
    expect(s.f.ib.reverseChanges).toEqual([])
    expect((await s.f.repos.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBeNull()
    expect(s.f.sent).toEqual([])
  })

  test('a bad value with reverseFrom: 400 invalid reverseAboveTenths and nothing written; no run: 404', async () => {
    const { s, id } = await seeded()
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 200, reverseFrom: 'now' })))
      .toEqual({ status: 400, body: { error: 'invalid reverseAboveTenths' } })
    expect(await s.req('POST', '/api/ib/runs/9999/settings', await bodyOf(s, id, { reverseFrom: 'now' }))).toEqual({ status: 404, body: { error: 'not found' } })
    expect(s.f.ib.reverseChanges).toEqual([])
    expect(s.f.sent).toEqual([])
  })

  test('the 04:30 row and the resend row both check same: true through GET /log/:logId/check', async () => {
    const { s, id } = await seeded()
    await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174, reverseFrom: 'now' }))
    const [morning, resend] = s.f.ib.logs
    expect([morning!.kind, resend!.kind]).toEqual(['morning', 'resend'])
    for (const row of [morning!, resend!]) {
      expect(await s.req('GET', `/api/ib/runs/${id}/log/${row.id}/check`)).toMatchObject({ status: 200, body: { same: true, fields: [], ordersChanged: false } })
    }
  })
})

describe('POST /api/ib/runs/:id/settings with the price trigger', () => {
  test('a box tick from the next day: 204, a row (next day, no threshold, box on), the detail shows it pending, the run keeps the box', async () => {
    const { s, id } = await seeded()
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseOnPrice: true, reverseFrom: 'next' }))).status).toBe(204)
    expect(s.f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])).toEqual([[NEXT, null, true]])
    expect((await planOf(s, id)).reverse).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: NEXT, aboveTenths: 190, isDefault: true, onPrice: true } })
    expect((await s.f.repos.ibRunRepo.get(id))!.reverseOnPrice).toBe(true)
    expect(s.f.sent).toEqual([])
  })
})

