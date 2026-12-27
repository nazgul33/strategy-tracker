import { describe, expect, spyOn, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { json, loginAs, makeCollectFake, makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'
import { deferred, tick } from './deferred'

async function setup(over: { morningIdle?: () => Promise<void>; withCollect?: boolean } = {}) {
  const f = makeFakes()
  const collect = makeCollectFake(f.bars)
  const deps = { ...makeDeps(f), ...(over.withCollect === false ? {} : { collectBars: collect.collectBars }), morningIdle: over.morningIdle ?? (async () => {}) }
  const app = createApp(deps)
  const headers = await loginAs(app)
  const post = (ticker: string, body: unknown = { size: '30m' }) =>
    app.request(`/api/price-bars/${ticker}/collect`, { method: 'POST', body: body === null ? undefined : JSON.stringify(body), headers: { ...json, ...headers } })
  const row = async (ticker: string) => (await f.bars.priceBarRepo.status()).find((r) => r.ticker === ticker)
  const ready = async (ticker: string) => (await app.request(`/api/price-bars/${ticker}/ready`, { headers })).json()
  return { f, collect, post, row, ready }
}

describe('POST /api/price-bars/:ticker/collect', () => {
  test('30m on a new ticker makes the row (source sim, today), asks 60d, marks it and answers the count; 1h after it asks 730d and marks 1h', async () => {
    const { f, collect, post, row } = await setup()
    const res = await post('soxl')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, count: 2 })
    expect(collect.calls).toEqual([{ ticker: 'SOXL', size: '30m', range: '60d' }])
    expect(await row('SOXL')).toMatchObject({ source: 'sim', simUsedOn: '2026-11-10', backfilled30m: true, backfilled1h: false, count30m: 2 })
    expect(f.bars.tickerRows.size).toBe(1)

    const hour = await post('SOXL', { size: '1h' })
    expect(hour.status).toBe(200)
    expect(await hour.json()).toEqual({ ok: true, count: 2 })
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

  test('an existing owner row keeps its source; sim_used_on is today, a telling is cleared and an old mark is made again with the present time', async () => {
    const { f, post, row } = await setup()
    await f.bars.priceBarRepo.tickers.ensure('SOXL', 'owner')
    Object.assign(f.bars.tickerRows.get('SOXL')!, { removalToldOn: '2026-11-01', backfilled30mAt: 1000 })
    expect((await post('SOXL')).status).toBe(200)
    expect(await row('SOXL')).toMatchObject({ source: 'owner', simUsedOn: '2026-11-10', removalToldOn: null })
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

  test('no-data is 404 unknown-symbol: a row this call made is gone, an existing row stays, with or without candles', async () => {
    const { f, collect, post, row } = await setup()
    await f.bars.priceBarRepo.tickers.ensure('SOXL', 'owner')
    f.bars.rows.push({ ...candle('2026-11-09', 0), ticker: 'SOXL', barSize: '30m' })
    await f.bars.priceBarRepo.tickers.ensure('QQQ', 'owner')
    collect.outcome = 'no-data'
    collect.effect = async () => {}
    for (const ticker of ['ZZZX', 'SOXL', 'QQQ']) {
      const res = await post(ticker)
      expect([ticker, res.status, await res.json()]).toEqual([ticker, 404, { error: 'unknown-symbol' }])
    }
    expect([...f.bars.tickerRows.keys()].sort()).toEqual(['QQQ', 'SOXL'])
    expect(await row('SOXL')).toMatchObject({ source: 'owner', count30m: 1 })
  })

  test('30m that stores nothing is 404 no-candles with no mark: a row this call made is gone, an existing owner row stays an owner row', async () => {
    const { f, collect, post, row } = await setup()
    await f.bars.priceBarRepo.tickers.ensure('QQQ', 'owner')
    collect.effect = async () => {}
    for (const ticker of ['ZZZY', 'QQQ']) {
      const res = await post(ticker)
      expect([ticker, res.status, await res.json()]).toEqual([ticker, 404, { error: 'no-candles' }])
    }
    expect([...f.bars.tickerRows.keys()]).toEqual(['QQQ'])
    expect(await row('ZZZY')).toBeUndefined()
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

  test('failed, split-pending, splits-changed and a collector that throws: 502 try-again, no mark written', async () => {
    const { f, collect, post } = await setup()
    collect.effect = async () => {}
    for (const outcome of ['failed', 'split-pending', 'splits-changed', 'throws'] as const) {
      if (outcome === 'throws') collect.effect = async () => { throw new Error('boom') }
      else collect.outcome = outcome
      const errors = spyOn(console, 'error').mockImplementation(() => {})
      try {
        const res = await post('SOXL')
        expect([outcome, res.status, await res.json()]).toEqual([outcome, 502, { error: 'try-again' }])
        expect([outcome, f.bars.tickerRows.get('SOXL')!.backfilled30mAt]).toEqual([outcome, null])
      } finally { errors.mockRestore() }
    }
  })

  test('the collector is not asked while a pass of the 04:30 job runs', async () => {
    const { promise: idle, release } = deferred()
    const { collect, post } = await setup({ morningIdle: () => idle })
    const pending = post('SOXL')
    await tick(20)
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
})
