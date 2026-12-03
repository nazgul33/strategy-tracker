import { describe, expect, test } from 'bun:test'
import { createRun } from './http-fakes'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const DAY = '2026-12-08'
const NEXT = '2026-12-09'
const AM = '2026-12-08T10:00:00Z' // 05:00 New York

async function seeded() {
  const s = await ibSetup(AM)
  const id = await newIbRun(s, { costPpm: 0, splits: 20 })
  startCycleOn(s, id, '2026-12-07')
  await seedIbFill(s, id, 'buy', 175, 100_000n, '2026-12-07')
  await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 100_000n, source: 'premarket' })
  return { s, id }
}

const bodyOf = async (s: IbSetup, id: number, over: Record<string, unknown> = {}) => {
  const { run } = (await s.req('GET', `/api/ib/runs/${id}`)).body
  return { ...run.settings, costPpm: run.costPpm, ...over }
}
const rows = (s: IbSetup) => s.f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths])
const del = (s: IbSetup, id: number | string, date: string) => s.req('DELETE', `/api/ib/runs/${id}/reverse-changes/${date}`)

describe('DELETE /api/ib/runs/:id/reverse-changes/:date', () => {
  test('204 after a next-day save; GET /api/ib/runs/:id then has reverse.pending null; no message sent', async () => {
    const { s, id } = await seeded()
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 180, reverseFrom: 'next' }))).status).toBe(204)
    expect(rows(s)).toEqual([[NEXT, 180]])
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.reverse).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: NEXT, aboveTenths: 180, isDefault: false, onPrice: false } })

    expect(await del(s, id, NEXT)).toEqual({ status: 204, body: null })
    expect(rows(s)).toEqual([])
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.reverse).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: null })
    expect((await s.f.repos.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBeNull()
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toEqual([])
    expect(s.f.notifications).toEqual([])
  })

  test('404 { error: "not found" } for no run, an MR run id, "2026-02-30", and no row that day', async () => {
    const { s, id } = await seeded()
    await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 180, reverseFrom: 'next' }))
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100_000 })
    const notFound = { status: 404, body: { error: 'not found' } }
    expect(await del(s, 9999, NEXT)).toEqual(notFound)
    expect(await del(s, 'abc', NEXT)).toEqual(notFound)
    expect(await del(s, mr, NEXT)).toEqual(notFound)
    expect(await del(s, id, '2026-02-30')).toEqual(notFound)
    expect(await del(s, id, 'not-a-day')).toEqual(notFound)
    expect(await del(s, id, '2026-12-10')).toEqual(notFound)
    expect(rows(s)).toEqual([[NEXT, 180]])
    expect((await s.f.repos.ibRunRepo.get(id))!.reverseAboveTenths).toBe(180)
  })

  test('409 { error: "ib-reverse-change-applies" } for the order day\'s row; 409 { error: "ib-run-closed" } after the run is closed', async () => {
    const { s, id } = await seeded()
    await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174 }))
    expect(rows(s)).toEqual([[DAY, 174]])
    expect(await del(s, id, DAY)).toEqual({ status: 409, body: { error: 'ib-reverse-change-applies' } })
    expect(rows(s)).toEqual([[DAY, 174]])

    await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 180, reverseFrom: 'next' }))
    expect(rows(s)).toEqual([[DAY, 174], [NEXT, 180]])
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).status).toBe(200)
    expect(await del(s, id, NEXT)).toEqual({ status: 409, body: { error: 'ib-run-closed' } })
    expect(rows(s)).toEqual([[DAY, 174], [NEXT, 180]])
    expect(s.f.sent).toEqual([])
  })

  test('GET /api/ib/runs/:id carries reverse: { aboveTenths, isDefault, pending }', async () => {
    const { s, id } = await seeded()
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.reverse).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: null })
    await s.req('POST', `/api/ib/runs/${id}/settings`, await bodyOf(s, id, { reverseAboveTenths: 174 }))
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.reverse).toEqual({ aboveTenths: 174, isDefault: false, onPrice: false, pending: null })
  })
})
