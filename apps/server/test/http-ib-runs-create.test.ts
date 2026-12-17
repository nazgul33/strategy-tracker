import { describe, test, expect } from 'bun:test'
import { createRun } from './http-fakes'
import { BASE, TUE_AM, ibSetup, newIbRun } from './ib-http-fixture'

describe('auth', () => {
  test('401 without a token', async () => {
    const { app } = await ibSetup(TUE_AM)
    expect((await app.request('/api/ib/runs')).status).toBe(401)
  })
})

describe('POST /api/ib/runs', () => {
  test('applies the defaults of a TQQQ run and starts cycle 1 today', async () => {
    const s = await ibSetup(TUE_AM)
    const res = await s.req('POST', '/api/ib/runs', BASE)
    expect(res.status).toBe(201)
    expect(res.body).toEqual({ id: s.f.ib.runs[0]!.id })
    expect(s.f.ib.runs[0]).toMatchObject({
      ticker: 'TQQQ', name: 'ib', costPpm: 700, splits: 40, poolCents: 200_000, volatilityPpm: 150_000, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30, compounding: false, status: 'active',
    })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(s.f.ib.cycles[0]).toMatchObject({ seq: 1, startDate: '2026-12-08', poolCents: 200_000, surplusCents: 0, costPpm: 700, openFillId: 0 })
  })
  test('a SOXL run defaults to 200_000 twice', async () => {
    const s = await ibSetup(TUE_AM)
    await newIbRun(s, { ticker: 'SOXL' })
    expect(s.f.ib.runs[0]).toMatchObject({ volatilityPpm: 200_000, takeProfitPpm: 200_000 })
  })
  test('a ticker sent as " soxl " is stored trimmed and upper-cased, with the SOXL defaults (the defaults are a regression pin)', async () => {
    const s = await ibSetup(TUE_AM)
    await newIbRun(s, { ticker: ' soxl ' })
    expect(s.f.ib.runs[0]).toMatchObject({ ticker: 'SOXL', volatilityPpm: 200_000, takeProfitPpm: 200_000 })
  })
  test('honours every supplied field', async () => {
    const s = await ibSetup(TUE_AM)
    const body = {
      splits: 20, volatilityPpm: 100_000, takeProfitPpm: 120_000, takeProfitType: 'loc', acceptancePpm: 250_000, firstBigPpm: 0, midBigPpm: 250_000,
      ladderCoverPpm: 200_000, ladderMaxRows: 0, compounding: true, costPpm: 0,
    }
    await newIbRun(s, body)
    expect(s.f.ib.runs[0]).toMatchObject(body)
    expect(s.f.ib.cycles[0]).toMatchObject({ splits: 20, volatilityPpm: 100_000, costPpm: 0 })
  })
  test('the limits are accepted', async () => {
    const s = await ibSetup(TUE_AM)
    const res = await s.req('POST', '/api/ib/runs', {
      ...BASE, name: 'n'.repeat(128), ticker: 't'.repeat(16), poolCents: 2_147_483_647, volatilityPpm: 999_999, takeProfitPpm: 5_000_000,
      acceptancePpm: 999_999, firstBigPpm: 999_999, midBigPpm: 999_999, ladderCoverPpm: 999_999, ladderMaxRows: 30,
    })
    expect(res.status).toBe(201)
  })

  const bad: [string, Record<string, unknown>][] = [
    ['name', { name: ' ' }], ['name', { name: 5 }], ['name', { name: 'x'.repeat(129) }],
    ['ticker', { ticker: '' }], ['ticker', { ticker: undefined }], ['ticker', { ticker: 'x'.repeat(17) }],
    ['poolCents', { poolCents: undefined }], ['poolCents', { poolCents: '100' }], ['poolCents', { poolCents: 1.5 }], ['poolCents', { poolCents: 39 }],
    ['poolCents', { poolCents: 2_147_483_648 }], ['poolCents', { splits: 20, poolCents: 19 }],
    ['splits', { splits: 25 }], ['splits', { splits: '20' }],
    ['volatilityPpm', { volatilityPpm: 0 }], ['volatilityPpm', { volatilityPpm: 1_000_000 }], ['volatilityPpm', { volatilityPpm: 1.5 }],
    ['takeProfitPpm', { takeProfitPpm: 0 }], ['takeProfitPpm', { takeProfitPpm: 5_000_001 }],
    ['takeProfitType', { takeProfitType: 'x' }],
    ['acceptancePpm', { acceptancePpm: 0 }], ['acceptancePpm', { acceptancePpm: 1_000_000 }],
    ['firstBigPpm', { firstBigPpm: -1 }], ['firstBigPpm', { firstBigPpm: 300_001 }], ['firstBigPpm', { acceptancePpm: 100_000, firstBigPpm: 100_001 }],
    ['midBigPpm', { midBigPpm: -1 }], ['midBigPpm', { midBigPpm: 300_001 }],
    ['ladderCoverPpm', { ladderCoverPpm: 0 }], ['ladderCoverPpm', { ladderCoverPpm: 1_000_000 }],
    ['ladderMaxRows', { ladderMaxRows: -1 }], ['ladderMaxRows', { ladderMaxRows: 31 }],
    ['compounding', { compounding: 'yes' }], ['compounding', { compounding: 1 }],
    ['costPpm', { costPpm: 5 }], ['costPpm', { costPpm: 1_000_010 }], ['costPpm', { costPpm: -10 }],
  ]
  for (const [field, patch] of bad) {
    test(`${field} ${JSON.stringify(patch)} is refused`, async () => {
      const s = await ibSetup(TUE_AM)
      expect(await s.req('POST', '/api/ib/runs', { ...BASE, ...patch })).toEqual({ status: 400, body: { error: `invalid ${field}` } })
      expect(s.f.ib.runs).toHaveLength(0)
    })
  }

  test('a taken name answers 409, whichever strategy holds it', async () => {
    const s = await ibSetup(TUE_AM)
    await newIbRun(s)
    expect(await s.req('POST', '/api/ib/runs', BASE)).toEqual({ status: 409, body: { error: 'ib-name-taken' } })
    await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100_000 })
    expect((await s.req('POST', '/api/ib/runs', { ...BASE, name: 'mr' })).status).toBe(409)
    expect((await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 })).status).toBe(201)
    expect((await s.req('POST', '/api/ib/runs', { ...BASE, name: 'vr' })).body).toEqual({ error: 'ib-name-taken' })
  })
})

