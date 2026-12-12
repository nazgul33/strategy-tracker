import { expect, test } from 'bun:test'
import { simHttp } from './ib-sim-http-fixture'

test('POST /api/ib/sims with reverseAboveTenths 300 for 20 splits -> 400 invalid reverseAboveTenths', async () => {
  const s = await simHttp()
  const res = await s.req('POST', '/api/ib/sims', s.form({ reverseAboveTenths: 300 }))
  expect(res).toEqual({ status: 400, body: { error: 'invalid reverseAboveTenths' } })
  expect(s.f.ibSim.sims).toEqual([])
  expect(s.calls).toEqual([])
})

test('a sim with 174 stores the settings with reverseAboveTenths 174 and GET /api/ib/sims/:id answers it; without it the settings have no key', async () => {
  const s = await simHttp()
  expect((await s.req('POST', '/api/ib/sims', s.form({ reverseAboveTenths: 174 }))).body).toEqual({ id: 1 })
  expect((await s.req('POST', '/api/ib/sims', s.form())).body).toEqual({ id: 2 })

  expect(s.f.ibSim.sims[0]!.settings.reverseAboveTenths).toBe(174)
  expect((await s.req('GET', '/api/ib/sims/1')).body.settings.reverseAboveTenths).toBe(174)
  expect('reverseAboveTenths' in s.f.ibSim.sims[1]!.settings).toBe(false)
  expect('reverseAboveTenths' in (await s.req('GET', '/api/ib/sims/2')).body.settings).toBe(false)
})

test('POST /api/ib/sims with reverseOnPrice true stores it in the settings; a string answers 400 invalid reverseOnPrice', async () => {
  const s = await simHttp()
  expect(await s.req('POST', '/api/ib/sims', s.form({ reverseOnPrice: 'yes' }))).toEqual({ status: 400, body: { error: 'invalid reverseOnPrice' } })
  expect(s.f.ibSim.sims).toEqual([])
  expect(s.calls).toEqual([])

  expect((await s.req('POST', '/api/ib/sims', s.form({ reverseOnPrice: true }))).body).toEqual({ id: 1 })
  expect(s.f.ibSim.sims[0]!.settings.reverseOnPrice).toBe(true)
  expect((await s.req('GET', '/api/ib/sims/1')).body.settings.reverseOnPrice).toBe(true)
})

test('reverseOnPrice is absent from the settings when the box is not sent, and false is stored as false when it is sent unchecked', async () => {
  const s = await simHttp()
  expect((await s.req('POST', '/api/ib/sims', s.form())).body).toEqual({ id: 1 })
  expect((await s.req('POST', '/api/ib/sims', s.form({ reverseOnPrice: false }))).body).toEqual({ id: 2 })
  expect('reverseOnPrice' in s.f.ibSim.sims[0]!.settings).toBe(false)
  expect('reverseOnPrice' in (await s.req('GET', '/api/ib/sims/1')).body.settings).toBe(false)
  expect(s.f.ibSim.sims[1]!.settings.reverseOnPrice).toBe(false)
  expect((await s.req('GET', '/api/ib/sims/2')).body.settings.reverseOnPrice).toBe(false)
})
