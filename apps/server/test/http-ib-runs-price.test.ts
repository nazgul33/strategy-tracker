import { describe, test, expect } from 'bun:test'
import { ibSetup, type IbSetup } from './ib-http-fixture'

const TUE_AM = '2026-12-08T15:00:00Z'
const BASE = { name: 'ib', ticker: 'TQQQ', poolCents: 200_000 }

const settingsOf = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body.run

describe('POST /api/ib/runs with the price trigger', () => {
  test('reverseOnPrice true is stored on the run and on cycle 1 and shown in the settings; absent shows no key', async () => {
    const s = await ibSetup(TUE_AM)
    const res = await s.req('POST', '/api/ib/runs', { ...BASE, reverseOnPrice: true })
    expect(res.status).toBe(201)
    expect(s.f.ib.runs[0]).toMatchObject({ reverseOnPrice: true })
    expect(s.f.ib.cycles[0]).toMatchObject({ reverseOnPrice: true })
    expect((await settingsOf(s, res.body.id)).settings.reverseOnPrice).toBe(true)
    const plain = await s.req('POST', '/api/ib/runs', { ...BASE, name: 'plain', reverseOnPrice: false })
    expect(plain.status).toBe(201)
    expect('reverseOnPrice' in (await settingsOf(s, plain.body.id)).settings).toBe(false)
    expect('reverseOnPrice' in s.f.ib.runs[1]!).toBe(false)
  })
  const bad: [string, Record<string, unknown>][] = [
    ['reverseOnPrice', { reverseOnPrice: 'yes' }], ['reverseOnPrice', { reverseOnPrice: 1 }], ['reverseOnPrice', { reverseOnPrice: null }],
  ]
  for (const [field, patch] of bad) {
    test(`${field} ${JSON.stringify(patch)} is refused`, async () => {
      const s = await ibSetup(TUE_AM)
      expect(await s.req('POST', '/api/ib/runs', { ...BASE, ...patch })).toEqual({ status: 400, body: { error: `invalid ${field}` } })
      expect(s.f.ib.runs).toHaveLength(0)
    })
  }
})
