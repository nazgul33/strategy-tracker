import { describe, test, expect } from 'bun:test'
import { ibSetup, newIbRun } from './ib-http-fixture'

// 22:05 UTC is 17:05 in New York, after the 16:00 close.
const AFTER_CLOSE = '2026-12-09T22:05:00Z'

describe('PATCH /api/ib/runs/:id and the close date', () => {
  test('PATCH closed stores the New York calendar date of the clock, also after 16:00', async () => {
    const s = await ibSetup(AFTER_CLOSE)
    const id = await newIbRun(s)
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).status).toBe(200)
    expect(s.f.ib.runs[0]!.closedOn).toBe('2026-12-09')
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.run.closedOn).toBe('2026-12-09')
    const list = (await s.req('GET', '/api/ib/runs')).body
    expect(list.find((r: { id: number }) => r.id === id).closedOn).toBe('2026-12-09')
  })

  test('PATCH paused stores none; a run never closed reads closedOn null', async () => {
    const s = await ibSetup(AFTER_CLOSE)
    const id = await newIbRun(s)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.run.closedOn).toBeNull()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    expect(s.f.ib.runs[0]!.closedOn).toBeNull()
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.run.closedOn).toBeNull()
    expect((await s.req('GET', '/api/ib/runs')).body[0].closedOn).toBeNull()
  })
})
