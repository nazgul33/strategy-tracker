import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { json, loginAs, makeCollectFake, makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'

async function setup(over: { morningIdle?: () => Promise<void>; withCollect?: boolean } = {}) {
  const f = makeFakes()
  const collect = makeCollectFake(f.bars)
  const deps = { ...makeDeps(f), ...(over.withCollect === false ? {} : { collectBars: collect.collectBars }), morningIdle: over.morningIdle ?? (async () => {}) }
  const app = createApp(deps)
  const headers = await loginAs(app)
  const post = (ticker: string, body: unknown = { size: '30m' }, auth = true) =>
    app.request(`/api/price-bars/${ticker}/collect`, { method: 'POST', body: body === null ? undefined : JSON.stringify(body), headers: auth ? { ...json, ...headers } : json })
  const row = async (ticker: string) => (await f.bars.priceBarRepo.status()).find((r) => r.ticker === ticker)
  const ready = async (ticker: string) => (await app.request(`/api/price-bars/${ticker}/ready`, { headers })).json()
  return { f, collect, post, row, ready }
}

describe('POST /api/price-bars/:ticker/collect', () => {
  test('30m on a new ticker: the row is made with source sim and today, the collector is asked 60d, the mark is written, 200 with the count', async () => {
    const { f, collect, post, row } = await setup()
    const res = await post('soxl')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, count: 2 })
    expect(collect.calls).toEqual([{ ticker: 'SOXL', size: '30m', range: '60d' }])
    expect(await row('SOXL')).toMatchObject({ source: 'sim', simUsedOn: '2026-11-10', backfilled30m: true, backfilled1h: false, count30m: 2 })
    expect(f.bars.tickerRows.size).toBe(1)
  })

  test('1h after the 30-minute backfill: 730d, the 1-hour mark, the count of 1-hour candles', async () => {
    const { collect, post, row } = await setup()
    expect((await post('SOXL', { size: '30m' })).status).toBe(200)
    const res = await post('SOXL', { size: '1h' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, count: 2 })
    expect(collect.calls.at(-1)).toEqual({ ticker: 'SOXL', size: '1h', range: '730d' })
    expect(await row('SOXL')).toMatchObject({ backfilled30m: true, backfilled1h: true, count30m: 2, count1h: 2 })
  })

  test('1h before the 30-minute backfill is marked: 409 bars-30m-first, no row made, the collector not asked', async () => {
    const { collect, post, row } = await setup()
    const res = await post('SOXL', { size: '1h' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'bars-30m-first' })
    expect(collect.calls).toEqual([])
    expect(await row('SOXL')).toBeUndefined()
  })

  test('an existing owner row keeps its source; sim_used_on is today and a telling is cleared', async () => {
    const { f, post, row } = await setup()
    await f.bars.priceBarRepo.tickers.ensure('SOXL', 'owner')
    f.bars.tickerRows.get('SOXL')!.removalToldOn = '2026-11-01'
    expect((await post('SOXL')).status).toBe(200)
    expect(await row('SOXL')).toMatchObject({ source: 'owner', simUsedOn: '2026-11-10', removalToldOn: null })
  })

  test('a marked ticker is marked again with the present time', async () => {
    const { f, post } = await setup()
    await f.bars.priceBarRepo.tickers.ensure('SOXL', 'owner')
    f.bars.tickerRows.get('SOXL')!.backfilled30mAt = 1000
    expect((await post('SOXL')).status).toBe(200)
    expect(f.bars.tickerRows.get('SOXL')!.backfilled30mAt!).toBeGreaterThan(1_000_000)
  })

  test('terms-changed: 409 ticker-held', async () => {
    const { collect, post } = await setup()
    collect.outcome = 'terms-changed'
    collect.effect = async () => {}
    const res = await post('SOXL')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'ticker-held' })
  })

  test('no-data on a ticker this call made: 404 unknown-symbol and the row is gone', async () => {
    const { f, collect, post } = await setup()
    collect.outcome = 'no-data'
    collect.effect = async () => {}
    const res = await post('ZZZX')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'unknown-symbol' })
    expect(f.bars.tickerRows.size).toBe(0)
  })

  test('no-data on a ticker that has candles: 404 unknown-symbol and the row stays', async () => {
    const { f, collect, post, row } = await setup()
    await f.bars.priceBarRepo.tickers.ensure('SOXL', 'owner')
    f.bars.rows.push({ ...candle('2026-11-09', 0), ticker: 'SOXL', barSize: '30m' })
    collect.outcome = 'no-data'
    collect.effect = async () => {}
    expect((await post('SOXL')).status).toBe(404)
    expect(await row('SOXL')).toMatchObject({ source: 'owner', count30m: 1 })
  })

  test('no-data on an existing row with no candle: 404 and the row stays (this call did not make it)', async () => {
    const { f, collect, post } = await setup()
    await f.bars.priceBarRepo.tickers.ensure('SOXL', 'owner')
    collect.outcome = 'no-data'
    collect.effect = async () => {}
    expect((await post('SOXL')).status).toBe(404)
    expect(f.bars.tickerRows.has('SOXL')).toBe(true)
  })

  test('30m that stores nothing on a ticker this call made: 404 no-candles, no mark, no row left', async () => {
    const { f, collect, post, row } = await setup()
    collect.effect = async () => {}
    const res = await post('ZZZY')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'no-candles' })
    expect(await row('ZZZY')).toBeUndefined()
    expect(f.bars.tickerRows.size).toBe(0)
  })

  test('30m that stores nothing on an existing owner row: 404 no-candles, no mark, the row stays an owner row', async () => {
    const { f, collect, post, row } = await setup()
    await f.bars.priceBarRepo.tickers.ensure('QQQ', 'owner')
    collect.effect = async () => {}
    const res = await post('QQQ')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'no-candles' })
    expect(await row('QQQ')).toMatchObject({ source: 'owner', backfilled30m: false, simUsedOn: '2026-11-10', count30m: 0 })
    expect(f.bars.tickerRows.get('QQQ')!.backfilled30mAt).toBeNull()
  })

  test('1h that stores nothing after the 30-minute backfill: 200 with count 0 and the 1-hour mark', async () => {
    const { f, collect, post, row } = await setup()
    expect((await post('SOXL', { size: '30m' })).status).toBe(200)
    collect.effect = async () => {}
    const res = await post('SOXL', { size: '1h' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, count: 0 })
    expect(await row('SOXL')).toMatchObject({ backfilled30m: true, backfilled1h: true, count1h: 0 })
    expect(f.bars.tickerRows.get('SOXL')!.backfilled1hAt).not.toBeNull()
  })

  test('failed, split-pending and splits-changed: 502 try-again, no mark written', async () => {
    const { f, collect, post } = await setup()
    collect.effect = async () => {}
    for (const outcome of ['failed', 'split-pending', 'splits-changed'] as const) {
      collect.outcome = outcome
      const res = await post('SOXL')
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'try-again' })
      expect(f.bars.tickerRows.get('SOXL')!.backfilled30mAt).toBeNull()
    }
  })

  test('a collector that throws: 502 try-again', async () => {
    const { collect, post } = await setup()
    collect.effect = async () => { throw new Error('boom') }
    const errors = console.error
    console.error = () => {}
    try {
      const res = await post('SOXL')
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'try-again' })
    } finally { console.error = errors }
  })

  test('the collector is not asked while a pass of the 04:30 job runs', async () => {
    let release!: () => void
    const idle = new Promise<void>((resolve) => { release = resolve })
    const { collect, post } = await setup({ morningIdle: () => idle })
    const pending = post('SOXL')
    await new Promise((r) => setTimeout(r, 20))
    expect(collect.calls).toEqual([])
    release()
    expect((await pending).status).toBe(200)
    expect(collect.calls).toHaveLength(1)
  })

  test('the row removed during the fetch: 502 try-again, the row exists again with source sim and is not marked; the next collect marks', async () => {
    const { f, collect, post, row, ready } = await setup()
    const stores = collect.effect
    collect.effect = async (ticker, size) => {
      await f.bars.priceBarRepo.remove(ticker)
      f.bars.rows.push({ ...candle('2026-11-09', 0), ticker, barSize: size })
    }
    const res = await post('SOXL')
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'try-again' })
    expect(await row('SOXL')).toMatchObject({ source: 'sim', backfilled30m: false, simUsedOn: '2026-11-10', count30m: 1 })
    expect(await ready('SOXL')).toMatchObject({ bars30m: 'needed' })
    expect([...new Set(f.bars.rows.map((r) => r.ticker))].every((t) => f.bars.tickerRows.has(t))).toBe(true)

    collect.effect = stores
    const again = await post('SOXL')
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ ok: true, count: 2 })
    expect(await row('SOXL')).toMatchObject({ backfilled30m: true, count30m: 2 })
    expect(await ready('SOXL')).toMatchObject({ bars30m: 'done' })
  })

  test('two requests for one new ticker at once: both 200, one row', async () => {
    const { f, post } = await setup()
    const [a, b] = await Promise.all([post('SOXL'), post('soxl')])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(f.bars.tickerRows.size).toBe(1)
    expect(f.bars.tickerRows.get('SOXL')).toMatchObject({ source: 'sim' })
  })

  test('a size that is not 30m or 1h, or no body: 400 invalid-body; a bad ticker: 400 invalid-ticker; nothing made, nothing asked', async () => {
    const { f, collect, post } = await setup()
    for (const body of [{ size: '5m' }, { size: 30 }, {}, null, 'x']) {
      const res = await post('SOXL', body)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-body' })
    }
    for (const bad of ['BRK%2FB', 'A'.repeat(17)]) {
      const res = await post(bad)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-ticker' })
    }
    expect(collect.calls).toEqual([])
    expect(f.bars.tickerRows.size).toBe(0)
  })

  test('without collectBars: 503 off', async () => {
    const { f, post } = await setup({ withCollect: false })
    const res = await post('SOXL')
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'off' })
    expect(f.bars.tickerRows.size).toBe(0)
  })

  test('no session: 401', async () => {
    const { collect, post } = await setup()
    expect((await post('SOXL', { size: '30m' }, false)).status).toBe(401)
    expect(collect.calls).toEqual([])
  })
})
