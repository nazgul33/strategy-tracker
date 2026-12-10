import { describe, expect, spyOn, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { loginAs, makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const headers = await loginAs(app)
  const restart = (ticker: string, auth = true) => app.request(`/api/price-bars/${ticker}/restart`, { method: 'POST', headers: auth ? headers : {} })
  return { f, restart }
}

type Fakes = Awaited<ReturnType<typeof setup>>['f']
async function seed(f: Fakes, ticker: string, held: boolean) {
  await f.bars.priceBarRepo.tickers.ensure(ticker, 'owner')
  await f.bars.priceBarRepo.tickers.markBackfilled(ticker, '30m')
  for (const size of ['30m', '1h'] as const) f.bars.rows.push({ ...candle('2026-11-09', 0), ticker, barSize: size })
  if (held) await f.bars.priceBarRepo.tickers.hold(ticker)
}

describe('POST /api/price-bars/:ticker/restart', () => {
  test('a held ticker: 200, its candles are gone, the hold and the backfill marks are cleared; the ticker in the path may be lower case', async () => {
    const { f, restart } = await setup()
    await seed(f, 'QID', true)
    await seed(f, 'OTHER', false)
    const res = await restart('qid')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(f.bars.rows.map((r) => r.ticker)).toEqual(['OTHER', 'OTHER'])
    const row = (await f.bars.priceBarRepo.status()).find((r) => r.ticker === 'QID')!
    expect(row).toMatchObject({ held: false, hold: null, backfilled30m: false, backfilled1h: false, count30m: 0, count1h: 0 })
  })

  test('the route passes the day of the request, which the repository keeps as the day of the restart', async () => {
    const { f, restart } = await setup()
    await seed(f, 'QID', true)
    await seed(f, 'OTHER', true)
    expect((await restart('QID')).status).toBe(200)
    expect(f.bars.tickerRows.get('QID')!.restartedOn).toBe('2026-11-10') // the fake `today` of the HTTP deps
    expect(f.bars.tickerRows.get('OTHER')!.restartedOn).toBeNull()
  })

  test('a ticker that is not held: 409 not-held, and nothing changes', async () => {
    const { f, restart } = await setup()
    await seed(f, 'QID', false)
    const res = await restart('QID')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'not-held' })
    expect(f.bars.rows).toHaveLength(2)
    expect((await f.bars.priceBarRepo.status())[0]).toMatchObject({ backfilled30m: true, count30m: 1, count1h: 1 })
  })

  test('a ticker with no row: 404 not-found', async () => {
    const { restart } = await setup()
    const res = await restart('NOPE')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not-found' })
  })

  test('a second press after the first: 409, the ticker no longer being held', async () => {
    const { f, restart } = await setup()
    await seed(f, 'QID', true)
    expect((await restart('QID')).status).toBe(200)
    expect((await restart('QID')).status).toBe(409)
  })

  test('the restart route reads the one row it restarts', async () => {
    const { f, restart } = await setup()
    await seed(f, 'TQQQ', true)
    await seed(f, 'OTHER', false)
    const status = spyOn(f.bars.priceBarRepo, 'status')
    expect((await restart('tqqq')).status).toBe(200)
    expect(status.mock.calls).toEqual([['TQQQ']])
  })

  test('behind the same sign-in as the status route', async () => {
    const { f, restart } = await setup()
    await seed(f, 'QID', true)
    expect((await restart('QID', false)).status).toBe(401)
    expect(f.bars.rows).toHaveLength(2)
  })
})
