import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { loginAs, makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const headers = await loginAs(app)
  const ready = (ticker: string, auth = true) => app.request(`/api/price-bars/${ticker}/ready`, { headers: auth ? headers : {} })
  return { f, ready }
}

describe('GET /api/price-bars/:ticker/ready', () => {
  test('a ticker with no row needs both steps', async () => {
    const { ready } = await setup()
    const res = await ready('SOXL')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ bars30m: 'needed', bars1h: 'needed', held: false })
  })

  test('a backfilled, current ticker is ready; lower case in the path is the same ticker', async () => {
    const { f, ready } = await setup()
    const repo = f.bars.priceBarRepo
    await repo.tickers.ensure('SOXL', 'owner')
    await repo.tickers.markBackfilled('SOXL', '30m')
    await repo.tickers.markBackfilled('SOXL', '1h')
    f.bars.rows.push({ ...candle('2026-11-09', 0), ticker: 'SOXL', barSize: '30m' })
    const res = await ready('soxl')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ bars30m: 'done', bars1h: 'done', held: false })
  })

  test('a held ticker says so', async () => {
    const { f, ready } = await setup()
    await f.bars.priceBarRepo.tickers.hold('SOXL')
    expect(((await (await ready('SOXL')).json()) as { held: boolean }).held).toBe(true)
  })

  test('a ticker that is not one ticker is 400 invalid-ticker', async () => {
    const { ready } = await setup()
    for (const bad of ['BRK%2FB', 'A'.repeat(17)]) {
      const res = await ready(bad)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-ticker' })
    }
  })

  test('no session: 401', async () => {
    const { ready } = await setup()
    expect((await ready('SOXL', false)).status).toBe(401)
  })
})
