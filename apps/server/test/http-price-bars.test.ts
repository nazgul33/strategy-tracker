import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { createApp } from '../src/http/app'
import { priceBarsRouter } from '../src/http/routes/price-bars'
import type { PriceBarsCounts } from '../src/pipeline/price-bars'
import { loginAs, makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'
import { NINE_03, setup as setupJob } from './price-bars-job-fixture'

type Fakes = ReturnType<typeof makeFakes>

// today in the fakes is Tuesday 2026-11-10, so the last finished trading day is Monday 2026-11-09
async function seed(f: Fakes, ticker: string, source: 'run' | 'owner', days: string[], backfilled = true) {
  await f.bars.priceBarRepo.tickers.ensure(ticker, source)
  if (backfilled) await f.bars.priceBarRepo.tickers.markBackfilled(ticker, '30m')
  days.forEach((d, i) => f.bars.rows.push({ ...candle(d, i), ticker, barSize: '30m' }))
}

const last = (outcomes: PriceBarsCounts['outcomes'] | null) => () =>
  outcomes === null ? null : { at: new Date(), result: { tickers: 0, stored: 0, failed: 0, held: 0, backfilled: 0, outcomes } }

// the route with the newest run's outcomes given (the app mounts it with the job's own, tested last)
async function getStatus(f: Fakes, outcomes: PriceBarsCounts['outcomes'] | null) {
  const app = new Hono().route('/api', priceBarsRouter(makeDeps(f), last(outcomes)))
  return { res: await app.request('/api/price-bars/status') }
}

describe('GET /api/price-bars/status', () => {
  test('one row per collected ticker in ticker order, with counts, ISO instants and a state', async () => {
    const f = makeFakes()
    await seed(f, 'CCC', 'owner', ['2026-11-05'])
    await seed(f, 'AAA', 'run', ['2026-11-09', '2026-11-09', '2026-11-09'])
    await seed(f, 'BBB', 'owner', [], false)
    await seed(f, 'DDD', 'owner', ['2026-11-09'])
    f.bars.rows.push({ ...candle('2026-11-09', 0), ticker: 'AAA', barSize: '1h' })
    const { res } = await getStatus(f, { AAA: 'stored', DDD: 'terms-changed' })
    expect(res.status).toBe(200)
    const aaa = f.bars.rows.filter((r) => r.ticker === 'AAA' && r.barSize === '30m')
    expect(await res.json()).toEqual({
      tickers: [
        { ticker: 'AAA', source: 'run', count30m: 3, count1h: 1, oldest30m: new Date(Math.min(...aaa.map((r) => r.startAt)) * 1000).toISOString(), newest30m: new Date(Math.max(...aaa.map((r) => r.startAt)) * 1000).toISOString(), state: 'ok' },
        { ticker: 'BBB', source: 'owner', count30m: 0, count1h: 0, oldest30m: null, newest30m: null, state: 'backfilling' },
        { ticker: 'CCC', source: 'owner', count30m: 1, count1h: 0, oldest30m: '2026-11-05T14:30:00.000Z', newest30m: '2026-11-05T14:30:00.000Z', state: 'behind' },
        { ticker: 'DDD', source: 'owner', count30m: 1, count1h: 0, oldest30m: '2026-11-09T14:30:00.000Z', newest30m: '2026-11-09T14:30:00.000Z', state: 'terms-changed' },
      ],
    })
  })

  test('no run since the start: every ticker is judged by its stored candles alone, and nothing throws', async () => {
    const f = makeFakes()
    await seed(f, 'AAA', 'owner', ['2026-11-09'])
    await seed(f, 'BBB', 'owner', ['2026-11-04'])
    const { res } = await getStatus(f, null)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { tickers: { state: string }[] }).tickers.map((x) => x.state)).toEqual(['ok', 'behind'])
  })

  test('a ticker whose last outcome was failed keeps the state of its stored candles; an outcome of a ticker that is not stored is ignored', async () => {
    const f = makeFakes()
    await seed(f, 'AAA', 'owner', ['2026-11-09'])
    await seed(f, 'BBB', 'owner', ['2026-11-04'])
    await seed(f, 'CCC', 'owner', ['2026-11-09'])
    const { res } = await getStatus(f, { AAA: 'failed', BBB: 'failed', GONE: 'terms-changed' })
    expect(((await res.json()) as { tickers: { ticker: string; state: string }[] }).tickers.map((x) => [x.ticker, x.state]))
      .toEqual([['AAA', 'ok'], ['BBB', 'behind'], ['CCC', 'ok']])
  })

  test('an empty table answers an empty list', async () => {
    const { res } = await getStatus(makeFakes(), null)
    expect(await res.json()).toEqual({ tickers: [] })
  })

  test('the app mounts it behind the sign-in', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    expect((await app.request('/api/price-bars/status')).status).toBe(401)
    expect((await app.request('/api/price-bars/status', { headers: await loginAs(app) })).status).toBe(200)
  })

  test('it reads the newest run of the job itself: a ticker the run held for changed terms says so', async () => {
    const t = await setupJob({ now: NINE_03, owner: ['AAA', 'BBB'] })
    t.script.answers.set('BBB', 'terms-changed')
    await t.run()
    const deps = { ...makeDeps(makeFakes()), repos: { ...t.f.repos, priceBarRepo: t.bars.priceBarRepo }, today: () => '2026-12-16' }
    const app = createApp(deps as never)
    const res = await app.request('/api/price-bars/status', { headers: await loginAs(app) })
    expect(((await res.json()) as { tickers: { ticker: string; state: string }[] }).tickers.map((x) => [x.ticker, x.state])).toEqual([['AAA', 'ok'], ['BBB', 'terms-changed']])
  })
})
