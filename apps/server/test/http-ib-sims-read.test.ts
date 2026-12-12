import { describe, expect, test } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { simHttp } from './ib-sim-http-fixture'

async function twoSims() {
  const s = await simHttp()
  const a = await s.req('POST', '/api/ib/sims', s.form({ to: '2027-04-30' }))
  const b = await s.req('POST', '/api/ib/sims', s.form({ to: '2027-02-26', poolCents: 200_000 }))
  expect([a.status, b.status]).toEqual([200, 200])
  return s
}

describe('reading sims', () => {
  test('the list: newest first with poolCents and resultCents', async () => {
    const s = await twoSims()
    const res = await s.req('GET', '/api/ib/sims')
    expect(res.status).toBe(200)
    expect(res.body.map((r: { id: number }) => r.id)).toEqual([2, 1])
    expect(res.body[0]).toEqual({
      id: 2, ticker: 'SIMQ', from: '2027-01-04', to: '2027-02-26', poolCents: 200_000, resultCents: s.f.ibSim.sims[1]!.figures.resultCents, createdAt: '2027-01-01 00:00:00',
    })
    expect(res.body[1].poolCents).toBe(100_000)
  })

  test('a sim carries its figures and cycles and no days', async () => {
    const s = await twoSims()
    const res = await s.req('GET', '/api/ib/sims/1')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      id: 1, ticker: 'SIMQ', from: '2027-01-04', to: '2027-04-30', firstDay: '2027-01-04', costPpm: 700, engineVersion: IB_ENGINE_VERSION, stopReason: null, stoppedOn: null,
      settings: { splits: 20, poolCents: 100_000 },
    })
    expect(res.body.figures).toEqual(s.f.ibSim.sims[0]!.figures)
    expect(res.body.cycles.map((c: { seq: number }) => c.seq)).toEqual([1, 2])
    expect(res.body.cycles[0]).toMatchObject({ seq: 1, startDate: '2027-01-04', ended: true })
    expect(res.body).not.toHaveProperty('days')
  })

  test('a cycle\'s days: ascending, light, paged', async () => {
    const s = await twoSims()
    const first = await s.req('GET', '/api/ib/sims/1/cycles/1/days')
    expect(first.status).toBe(200)
    const total = first.body.total as number
    expect(total).toBeGreaterThan(20)
    expect(first.body.days).toHaveLength(10)
    const dates = first.body.days.map((d: { date: string }) => d.date)
    expect(dates).toEqual([...dates].sort())
    expect(dates[0]).toBe('2027-01-04')
    expect(first.body.days[0]).not.toHaveProperty('state')
    expect(first.body.days[0]).not.toHaveProperty('stateJson')
    expect(first.body.days[0]).toMatchObject({ cycleSeq: 1, kind: 'first-buy', close: '98500' })

    const next = await s.req('GET', '/api/ib/sims/1/cycles/1/days?offset=10&limit=10')
    expect(next.body.total).toBe(total)
    expect(next.body.days).toHaveLength(10)
    expect(next.body.days[0].date > dates[9]).toBe(true)
    const all = (await s.req('GET', '/api/ib/sims/1/cycles/1/days?limit=100')).body.days
    expect(next.body.days.map((d: { date: string }) => d.date)).toEqual(all.slice(10, 20).map((d: { date: string }) => d.date))
  })

  test('the paging is checked', async () => {
    const s = await twoSims()
    for (const q of ['limit=0', 'limit=101', 'offset=-1', 'offset=x', 'limit=1.5', 'limit=', 'offset=99999999999']) {
      const res = await s.req('GET', `/api/ib/sims/1/cycles/1/days?${q}`)
      expect({ q, status: res.status }).toEqual({ q, status: 400 })
    }
    expect((await s.req('GET', '/api/ib/sims/1/cycles/1/days?limit=x')).body).toEqual({ error: 'invalid limit' })
    expect((await s.req('GET', '/api/ib/sims/1/cycles/1/days?offset=x')).body).toEqual({ error: 'invalid offset' })
    expect((await s.req('GET', '/api/ib/sims/1/cycles/1/days?limit=100')).status).toBe(200)
  })

  test('a day\'s detail: the light fields and the parsed texts; bigints are decimal strings', async () => {
    const s = await twoSims()
    const res = await s.req('GET', '/api/ib/sims/1/days/2027-01-04')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ date: '2027-01-04', cycleSeq: 1, state: { cycleSeq: 1, date: '2027-01-04' } })
    expect(Array.isArray(res.body.orders)).toBe(true)
    expect(res.body.orders.length).toBeGreaterThan(0)
    expect(Array.isArray(res.body.explain)).toBe(true)
    expect(res.body.assumed).not.toBeNull()
    expect(Array.isArray(res.body.assumedExplain)).toBe(true)
    expect(typeof res.body.close).toBe('string')
    expect(typeof res.body.refPrice).toBe('string')
    expect(res.body).not.toHaveProperty('stateJson')
    expect(res.body).not.toHaveProperty('assumedJson')
  })

  test('404 for an unknown id, seq or date and for a path that is not a sim', async () => {
    const s = await twoSims()
    for (const path of [
      '/api/ib/sims/99', '/api/ib/sims/x', '/api/ib/sims/99/cycles/1/days', '/api/ib/sims/1/cycles/99/days', '/api/ib/sims/1/cycles/x/days',
      '/api/ib/sims/99/days/2027-01-04', '/api/ib/sims/1/days/2027-01-02', '/api/ib/sims/1/days/x',
    ]) {
      const res = await s.req('GET', path)
      expect({ path, status: res.status }).toEqual({ path, status: 404 })
    }
    expect((await s.req('DELETE', '/api/ib/sims/x')).status).toBe(404)
  })

  test('a day address that is not a real date answers 404 before the repository is read', async () => {
    const s = await twoSims()
    const asked: string[] = []
    const day = s.f.ibSim.repo.day
    s.f.ibSim.repo.day = async (id, date) => { asked.push(date); return day(id, date) }
    for (const date of ['2027-02-30', 'x', '2027-1-4', '20270104', '2027-01-04x']) {
      expect({ date, status: (await s.req('GET', `/api/ib/sims/1/days/${date}`)).status }).toEqual({ date, status: 404 })
    }
    expect(asked).toEqual([])
    expect((await s.req('GET', '/api/ib/sims/1/days/2027-01-04')).status).toBe(200)
    expect(asked).toEqual(['2027-01-04'])
  })

  test('delete: 204, then 404, and the sim\'s routes answer 404; the other sim stays', async () => {
    const s = await twoSims()
    expect((await s.req('DELETE', '/api/ib/sims/1')).status).toBe(204)
    expect((await s.req('DELETE', '/api/ib/sims/1')).status).toBe(404)
    expect((await s.req('GET', '/api/ib/sims/1')).status).toBe(404)
    expect((await s.req('GET', '/api/ib/sims/1/cycles/1/days')).status).toBe(404)
    expect((await s.req('GET', '/api/ib/sims/1/days/2027-01-04')).status).toBe(404)
    expect((await s.req('GET', '/api/ib/sims')).body.map((r: { id: number }) => r.id)).toEqual([2])
    expect((await s.req('GET', '/api/ib/sims/2')).status).toBe(200)
  })
})
