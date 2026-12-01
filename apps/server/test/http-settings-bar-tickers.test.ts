import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { makePriceBarsDeps } from '../src/wire/price-bars'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'
import { makeSplitCalendarFake } from './split-calendar-fakes'

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const put = (body: unknown) => app.request('/api/settings', { method: 'PUT', body: JSON.stringify(body), headers: { ...json, ...auth } })
  const get = async () => (await (await app.request('/api/settings', { headers: auth })).json()).barTickers
  return { f, put, get }
}

describe('http settings: barTickers', () => {
  test('a list survives the round trip: parsed, stored joined by a comma, answered as an array', async () => {
    const t = await setup()
    expect(await t.get()).toEqual([])
    expect((await t.put({ barTickers: 'tqqq, soxl\nUPRO' })).status).toBe(200)
    expect(t.f.settings.barTickers).toBe('TQQQ,SOXL,UPRO')
    expect(await t.get()).toEqual(['TQQQ', 'SOXL', 'UPRO'])
    expect((await t.put({ barTickers: ['spy', 'qqq'] })).status).toBe(200)
    expect(t.f.settings.barTickers).toBe('SPY,QQQ')
    expect((await t.put({ barTickers: '' })).status).toBe(200)
    expect(t.f.settings.barTickers).toBe('')
    expect(await t.get()).toEqual([])
  })

  test('a request without barTickers leaves the list alone', async () => {
    const t = await setup()
    await t.put({ barTickers: 'AAA' })
    await t.put({ visionModel: 'm2' })
    expect(await t.get()).toEqual(['AAA'])
  })

  test('an invalid list answers 400 invalid barTickers and writes nothing of the request, its other fields included', async () => {
    const t = await setup()
    await t.put({ barTickers: 'KEEP' })
    const before = { ...t.f.settings }
    for (const bad of ['TQ QQ$', 'ABCDEFGHIJK', Array.from({ length: 21 }, (_, i) => `T${i}`).join(','), 5, null, ['A', 7], {}]) {
      const res = await t.put({ visionModel: 'other', digestLang: 'ko', visionTimeoutSec: 90, barTickers: bad })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid barTickers' })
      expect(t.f.settings).toEqual(before)
    }
  })

  test('a valid list next to another invalid field is not written either: 400 for that field', async () => {
    const t = await setup()
    const a = await t.put({ barTickers: 'AAA', visionTimeoutSec: 3 })
    expect(a.status).toBe(400)
    expect(await a.json()).toEqual({ error: 'invalid visionTimeoutSec' })
    const b = await t.put({ barTickers: 'AAA', digestLang: 'fr', visionModel: 'm2' })
    expect(b.status).toBe(400)
    expect(await b.json()).toEqual({ error: 'invalid digestLang' })
    expect(t.f.settings).toEqual({})
  })

  test('a stored value that is not a list is answered as an empty one', async () => {
    const t = await setup()
    t.f.settings.barTickers = 'AAA,BB$'
    expect(await t.get()).toEqual([])
  })

  test('the job reads a list changed on the page at its next run, without a restart', async () => {
    const t = await setup()
    const deps = makePriceBarsDeps({
      repos: { priceBarRepo: t.f.repos.priceBarRepo as never, priceSplitRepo: t.f.repos.priceSplitRepo, splitCalendarRepo: makeSplitCalendarFake().splitCalendarRepo, settingsRepo: t.f.repos.settingsRepo },
      recordSplits: async () => ({ recorded: 0, pending: 0 }),
      today: () => '2026-11-10',
    })
    expect(await deps.ownerTickers()).toEqual([])
    await t.put({ barTickers: 'tqqq, soxl' })
    expect(await deps.ownerTickers()).toEqual(['TQQQ', 'SOXL'])
    await t.put({ barTickers: 'upro' })
    expect(await deps.ownerTickers()).toEqual(['UPRO'])
  })
})
