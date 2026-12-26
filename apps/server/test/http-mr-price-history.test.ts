import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeCachedBarReader } from '../src/market/bars'
import { makeFakes, makeDeps, loginAs } from './http-fakes'

describe('http price-history', async () => {
  // weekday-only calendar the backfill loop walks through, given today=2026-11-10
  const ALL_BARS = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09']

  test('serves collected bars sorted, close as string; 404 for unknown run', async () => {
    const f = makeFakes()
    f.runs.push({ id: 1, ticker: 'AAPL', name: 'r1', status: 'active' } as any)
    await f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'AAPL', tradeDate: '2026-11-09', close: 5000n },
      { ticker: 'AAPL', tradeDate: '2026-11-05', close: 4800n },
    ])
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const res = await app.request('/api/mr/runs/1/price-history', { headers: auth })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.start).toBe('2026-11-05')
    expect(body.bars.map((b: any) => b.tradeDate)).toEqual(['2026-11-05', '2026-11-09'])
    expect(body.bars[0].close).toBe('4800')
    const miss = await app.request('/api/mr/runs/99/price-history', { headers: auth })
    expect(miss.status).toBe(404)
  })

  test('?to is an inclusive upper bound; a malformed one is 400', async () => {
    const f = makeFakes()
    f.runs.push({ id: 1, ticker: 'AAPL', name: 'r1', status: 'active' } as any)
    await f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'AAPL', tradeDate: '2026-11-05', close: 4800n },
      { ticker: 'AAPL', tradeDate: '2026-11-06', close: 4900n },
      { ticker: 'AAPL', tradeDate: '2026-11-09', close: 5000n },
      { ticker: 'AAPL', tradeDate: '2026-11-10', close: 5100n },
    ])
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const dates = async (q: string) => (await (await app.request(`/api/mr/runs/1/price-history${q}`, { headers: auth })).json()).bars.map((b: any) => b.tradeDate)
    expect(await dates('?to=2026-11-09')).toEqual(['2026-11-05', '2026-11-06', '2026-11-09'])
    expect(await dates('?start=2026-11-06&to=2026-11-06')).toEqual(['2026-11-06'])
    expect(await dates('')).toEqual(['2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10'])
    for (const bad of ['to=tomorrow', 'to=2026-13-40x', 'to=', 'to=2026-02-30']) {
      const res = await app.request(`/api/mr/runs/1/price-history?${bad}`, { headers: auth })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid to' })
    }
  })

  test('closes read through the run’s split answers: a calendar-only answer converts the older closes, a recorded split leaves them', async () => {
    const f = makeFakes()
    f.runs.push({ id: 1, ticker: 'AAPL', name: 'r1', status: 'active' } as any)
    await f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'AAPL', tradeDate: '2026-11-05', close: 50_000n },
      { ticker: 'AAPL', tradeDate: '2026-11-06', close: 500_000n },
      { ticker: 'AAPL', tradeDate: '2026-11-09', close: 510_000n },
    ])
    await f.runSplits.runSplitRepo.insert({
      runId: 1, ticker: 'AAPL', effectiveOn: '2026-11-06', numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 10, cashInLieuCents: 0, sharesBefore: 100, stateBefore: null,
    })
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const closes = async () => (await (await app.request('/api/mr/runs/1/price-history', { headers: auth })).json()).bars.map((b: any) => b.close)
    expect(await closes()).toEqual(['500000', '500000', '510000'])
    f.priceSplits.push({ ticker: 'AAPL', effectiveOn: '2026-11-06', numerator: 1, denominator: 10, source: 'provider', recordedAt: '2026-11-06 12:00:00' })
    expect(await closes()).toEqual(['50000', '500000', '510000'])
  })

  test('a none answer, even one carrying a ratio, is stored as kind none and leaves the closes unchanged, where a converting answer of the same fixture changes them', async () => {
    const closesWith = async (kind: 'none' | 'confirmed') => {
      const f = makeFakes()
      f.runs.push({ id: 1, ticker: 'AAPL', name: 'r1', status: 'active' } as any)
      await f.repos.priceHistoryRepo.upsertMany([
        { ticker: 'AAPL', tradeDate: '2026-11-05', close: 50_000n },
        { ticker: 'AAPL', tradeDate: '2026-11-06', close: 500_000n },
        { ticker: 'AAPL', tradeDate: '2026-11-09', close: 510_000n },
      ])
      await f.runSplits.runSplitRepo.insert({
        runId: 1, ticker: 'AAPL', effectiveOn: '2026-11-06', numerator: 1, denominator: 10, kind, sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0, stateBefore: null,
      })
      expect(f.priceSplits).toEqual([])
      expect((await f.runSplits.runSplitRepo.listForRun(1)).map((a) => a.kind)).toEqual([kind])
      const app = createApp(makeDeps(f))
      const auth = await loginAs(app)
      const body = await (await app.request('/api/mr/runs/1/price-history', { headers: auth })).json()
      return body.bars.map((b: any) => b.close)
    }
    expect(await closesWith('none')).toEqual(['50000', '500000', '510000'])
    expect(await closesWith('confirmed')).toEqual(['500000', '500000', '510000'])
  })

  test('a start that is not a calendar date is ignored: no backfill, every bar served', async () => {
    const f = makeFakes()
    f.runs.push({ id: 1, ticker: 'AAPL', name: 'r1', status: 'active' } as any)
    await f.repos.priceHistoryRepo.upsertMany([
      { ticker: 'AAPL', tradeDate: '2026-11-05', close: 4800n },
      { ticker: 'AAPL', tradeDate: '2026-11-09', close: 5000n },
    ])
    let fetched = 0
    const deps = makeDeps(f)
    deps.fetchDailyBars = async () => {
      fetched += 1
      return []
    }
    const app = createApp(deps)
    const auth = await loginAs(app)
    for (const bad of ['2026-02-30', '2026-13-01', 'yesterday']) {
      const body = await (await app.request(`/api/mr/runs/1/price-history?start=${bad}`, { headers: auth })).json()
      expect(body.bars.map((b: any) => b.tradeDate)).toEqual(['2026-11-05', '2026-11-09'])
    }
    expect(fetched).toBe(0)
  })

  test('?start backfills once through the cached reader, which alone persists the bars', async () => {
    const f = makeFakes()
    f.runs.push({ id: 1, ticker: 'AAPL', name: 'r1', status: 'active' } as any)
    const calls: [string, string][] = []
    const upstream = async (_t: string, from: string, to: string) => {
      calls.push([from, to])
      const bars = ALL_BARS.filter((d) => d >= from && d <= to).map((d) => {
        const c = BigInt(d.slice(8)) * 100n
        return { date: d, open: c, high: c + 1n, low: c - 1n, close: c }
      })
      return { bars, splits: [] }
    }
    const deps = makeDeps(f)
    deps.fetchDailyBars = makeCachedBarReader({ upstream, repos: f.repos, today: deps.today })
    const upsertMany = f.repos.priceHistoryRepo.upsertMany
    let closeWrites = 0
    f.repos.priceHistoryRepo.upsertMany = async (rows: any) => {
      closeWrites += 1
      return upsertMany(rows)
    }
    const app = createApp(deps)
    const auth = await loginAs(app)

    const res = await app.request('/api/mr/runs/1/price-history?start=2026-11-02', { headers: auth })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(calls.length).toBe(1)
    expect(calls[0]).toEqual(['2026-11-02', '2026-11-09']) // to = prev trading day of today
    expect(body.bars.length).toBe(6)
    expect(body.start).toBe('2026-11-02')
    expect(f.priceHistory.length).toBe(6) // persisted for reuse
    expect(closeWrites).toBe(0)
    expect(f.priceHistory.every((r) => r.open !== undefined)).toBe(true)

    calls.length = 0
    const res2 = await app.request('/api/mr/runs/1/price-history?start=2026-11-02', { headers: auth })
    expect((await res2.json()).bars.length).toBe(6)
    expect(calls.length).toBe(0) // collected history is never refetched
  })

  test('the chart still serves legacy close-only rows after the OHLC migration', async () => {
    const f = makeFakes()
    f.runs.push({ id: 1, ticker: 'AAPL', name: 'r1', status: 'active' } as any)
    // what persistClose writes: a close with NULL open/high/low
    f.priceHistory.push({ ticker: 'AAPL', tradeDate: '2026-02-10', close: 5000n })
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const res = await app.request('/api/mr/runs/1/price-history', { headers: auth })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.bars.map((b: any) => b.tradeDate)).toContain('2026-02-10')
    expect(body.bars.find((b: any) => b.tradeDate === '2026-02-10').close).toBe('5000')
  })

  test('behind the cached reader: OHLC bars (date-keyed) back the chart and a wider start fetches only the gap', async () => {
    const f = makeFakes()
    f.runs.push({ id: 1, ticker: 'AAPL', name: 'r1', status: 'active' } as any)
    const calls: [string, string][] = []
    const upstream = async (_t: string, from: string, to: string) => {
      calls.push([from, to])
      const bars = ALL_BARS.filter((d) => d >= from && d <= to).map((d) => {
        const c = BigInt(d.slice(8)) * 100n
        return { date: d, open: c, high: c + 1n, low: c - 1n, close: c }
      })
      return { bars, splits: [] }
    }
    const deps = makeDeps(f)
    deps.fetchDailyBars = makeCachedBarReader({ upstream, repos: f.repos, today: deps.today })
    const app = createApp(deps)
    const auth = await loginAs(app)

    const res = await app.request('/api/mr/runs/1/price-history?start=2026-11-04', { headers: auth })
    const body = await res.json()
    expect(body.bars.map((b: any) => b.tradeDate)).toEqual(['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09'])
    expect(body.bars[0].close).toBe('400')
    expect(f.priceHistory.every((r) => r.open !== undefined)).toBe(true) // full OHLC cached
    expect(calls).toEqual([['2026-11-04', '2026-11-09']])

    calls.length = 0
    const res2 = await app.request('/api/mr/runs/1/price-history?start=2026-11-02', { headers: auth })
    expect((await res2.json()).bars.length).toBe(6)
    expect(calls).toEqual([['2026-11-02', '2026-11-03']]) // only the uncovered gap
  })
})
