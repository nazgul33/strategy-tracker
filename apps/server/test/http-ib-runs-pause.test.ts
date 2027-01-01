import { describe, test, expect } from 'bun:test'
import { ibSetup, newIbRun } from './ib-http-fixture'
import { insertLogRow } from './ib-plan-fixture'

const TUE_AM = '2026-12-08T15:00:00Z'

describe('pause intervals', () => {
  test('pausing on a trading morning before any log row starts today', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    expect(s.f.ib.runs[0]!.status).toBe('paused')
    expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: id, fromDate: '2026-12-08', toDate: null, reason: 'owner' }])
  })
  const holdsOf = (s: Awaited<ReturnType<typeof ibSetup>>) => s.f.ib.holds.map((h) => [h.reason, h.fromDate, h.toDate]).sort()
  const morning = (runId: number) => ({ runId, tradeDate: '2026-12-08', kind: 'morning' as const, stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 1 })
  test('pausing before the close with the day fixed starts today and holds the day too', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await insertLogRow(s.f.repos, morning(id))
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect(holdsOf(s)).toEqual([['no-data', '2026-12-08', '2026-12-09'], ['owner', '2026-12-08', null]])
    expect(s.f.ib.cancels).toEqual([{ runId: id, tradeDate: '2026-12-08', by: { cause: 'pause' } }])
  })
  test('pausing after the close with the day fixed starts on the next trading day', async () => {
    const s = await ibSetup('2026-12-08T22:00:00Z')
    const id = await newIbRun(s)
    await insertLogRow(s.f.repos, morning(id))
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect(holdsOf(s)).toEqual([['owner', '2026-12-09', null]])
    expect(s.f.ib.cancels).toEqual([])
  })
  test('a log row alone fixes nothing: pausing starts today and cancels nothing', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.f.repos.ibDayLogRepo.insert({ ...morning(id), kind: 'provisional' })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect(holdsOf(s)).toEqual([['owner', '2026-12-08', null]])
    expect(s.f.ib.cancels).toEqual([])
  })
  test('resuming on a trading morning ends the interval today', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).status).toBe(200)
    expect(s.f.ib.holds[0]).toMatchObject({ fromDate: '2026-12-08', toDate: '2026-12-08' })
    expect(s.f.ib.runs[0]!.status).toBe('active')
  })
  test('resuming after the close ends the interval on the next trading day', async () => {
    const s = await ibSetup('2026-12-08T22:00:00Z')
    const id = await newIbRun(s)
    Object.assign(s.f.ib.runs[0]!, { status: 'paused' })
    s.f.ib.holds.push({ id: 1, runId: id, fromDate: '2026-12-08', toDate: null, reason: 'owner' })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })
    expect(s.f.ib.holds[0]!.toDate).toBe('2026-12-09')
  })
  test('closing a paused run ends the interval too', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })
    expect(s.f.ib.holds[0]!.toDate).toBe('2026-12-08')
  })
})
