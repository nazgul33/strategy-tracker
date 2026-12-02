import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { emptyState } from '@st/core'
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

// the owner's list in the settings, as the settings route stores it: what the job collects besides the tickers of live runs
const listed = (f: Fakes, ...tickers: string[]) => { f.settings.barTickers = tickers.join(',') }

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
    await f.bars.priceBarRepo.tickers.hold('DDD')
    listed(f, 'AAA', 'BBB', 'CCC', 'DDD')
    const { res } = await getStatus(f, { AAA: 'stored' })
    expect(res.status).toBe(200)
    const aaa = f.bars.rows.filter((r) => r.ticker === 'AAA' && r.barSize === '30m')
    expect(await res.json()).toEqual({
      tickers: [
        { ticker: 'AAA', source: 'run', count30m: 3, count1h: 1, oldest30m: new Date(Math.min(...aaa.map((r) => r.startAt)) * 1000).toISOString(), newest30m: new Date(Math.max(...aaa.map((r) => r.startAt)) * 1000).toISOString(), state: 'ok', why: null, explanation: null, hold: null, removeOn: null },
        { ticker: 'BBB', source: 'owner', count30m: 0, count1h: 0, oldest30m: null, newest30m: null, state: 'backfilling', why: null, explanation: null, hold: null, removeOn: null },
        { ticker: 'CCC', source: 'owner', count30m: 1, count1h: 0, oldest30m: '2026-11-05T14:30:00.000Z', newest30m: '2026-11-05T14:30:00.000Z', state: 'behind', why: null, explanation: null, hold: null, removeOn: null },
        { ticker: 'DDD', source: 'owner', count30m: 1, count1h: 0, oldest30m: '2026-11-09T14:30:00.000Z', newest30m: '2026-11-09T14:30:00.000Z', state: 'terms-changed', why: null, explanation: null, hold: { since: expect.any(String), compared: null, differed: null, factorPpm: null }, removeOn: null },
      ],
    })
  })

  test('no run since the start: every ticker is judged by its stored candles alone, and nothing throws', async () => {
    const f = makeFakes()
    await seed(f, 'AAA', 'owner', ['2026-11-09'])
    await seed(f, 'BBB', 'owner', ['2026-11-04'])
    listed(f, 'AAA', 'BBB')
    const { res } = await getStatus(f, null)
    expect(res.status).toBe(200)
    expect(((await res.json()) as { tickers: { state: string }[] }).tickers.map((x) => x.state)).toEqual(['ok', 'behind'])
  })

  test('a ticker whose last outcome was failed keeps the state of its stored candles when it has some; an outcome of a ticker that is not stored is ignored', async () => {
    const f = makeFakes()
    await seed(f, 'AAA', 'owner', ['2026-11-09'])
    await seed(f, 'BBB', 'owner', ['2026-11-04'])
    await seed(f, 'CCC', 'owner', ['2026-11-09'])
    listed(f, 'AAA', 'BBB', 'CCC')
    const { res } = await getStatus(f, { AAA: 'failed', BBB: 'failed', GONE: 'terms-changed' })
    expect(((await res.json()) as { tickers: { ticker: string; state: string }[] }).tickers.map((x) => [x.ticker, x.state]))
      .toEqual([['AAA', 'ok'], ['BBB', 'behind'], ['CCC', 'ok']])
  })

  test('a ticker with no candle whose newest run failed is no-candles; with no run since the start it is backfilling', async () => {
    const f = makeFakes()
    await seed(f, 'AAA', 'owner', [], false)
    listed(f, 'AAA')
    const states = async (outcomes: PriceBarsCounts['outcomes'] | null) =>
      ((await (await getStatus(f, outcomes)).res.json()) as { tickers: { state: string }[] }).tickers.map((x) => x.state)
    expect(await states({ AAA: 'failed' })).toEqual(['no-candles'])
    expect(await states(null)).toEqual(['backfilling'])
  })

  test('a marked ticker with no candle and no run since the start reads backfilling with no reason, not up to date', async () => {
    const f = makeFakes()
    await seed(f, 'AAA', 'owner', [])
    listed(f, 'AAA')
    const { res } = await getStatus(f, null)
    expect(((await res.json()) as { tickers: { state: string; why: string | null }[] }).tickers.map((x) => [x.state, x.why])).toEqual([['backfilling', null]])
  })

  test('not-collected: a ticker whose run closed and one taken off the list, worked out from the runs and the settings at the request, with no run of the job since the start', async () => {
    const f = makeFakes()
    for (const tk of ['RUN', 'CLOSED', 'PAUSED', 'LISTED', 'OFF']) await seed(f, tk, tk === 'LISTED' || tk === 'OFF' ? 'owner' : 'run', ['2026-11-09'])
    const create = (ticker: string) => f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name: ticker, poolCents: 1, costPpm: 0, initialRunState: emptyState(10) })
    await create('RUN')
    const closed = await create('CLOSED')
    const paused = await create('PAUSED')
    await f.repos.runRepo.updateStatus(closed, 'closed')
    await f.repos.runRepo.updateStatus(paused, 'paused')
    listed(f, 'LISTED') // OFF was on the list once
    const states = async () =>
      ((await (await getStatus(f, null)).res.json()) as { tickers: { ticker: string; state: string }[] }).tickers.map((x) => [x.ticker, x.state])
    expect(await states()).toEqual([['CLOSED', 'not-collected'], ['LISTED', 'ok'], ['OFF', 'not-collected'], ['PAUSED', 'ok'], ['RUN', 'ok']])
    // the list is read at every request: a ticker put back on it is collected again
    listed(f, 'LISTED', 'OFF', 'CLOSED')
    expect(await states()).toEqual([['CLOSED', 'ok'], ['LISTED', 'ok'], ['OFF', 'ok'], ['PAUSED', 'ok'], ['RUN', 'ok']])
  })

  test('terms-changed comes from the hold the repository keeps, with no run of the job since the start; a held ticker that is not collected is not-collected', async () => {
    const f = makeFakes()
    await seed(f, 'AAA', 'owner', ['2026-11-09'])
    await seed(f, 'BBB', 'owner', ['2026-11-09'])
    await f.bars.priceBarRepo.tickers.hold('AAA')
    await f.bars.priceBarRepo.tickers.hold('BBB')
    listed(f, 'AAA')
    const { res } = await getStatus(f, null)
    expect(((await res.json()) as { tickers: { ticker: string; state: string }[] }).tickers.map((x) => [x.ticker, x.state])).toEqual([['AAA', 'terms-changed'], ['BBB', 'not-collected']])
  })

  test('why: the newest run\'s outcome of a behind ticker or one with no candle; none for a ticker that is ok, held or has no outcome', async () => {
    const f = makeFakes()
    await seed(f, 'BEH', 'owner', ['2026-11-04'])
    await seed(f, 'OLD', 'owner', ['2026-11-04'])
    await seed(f, 'NEW', 'owner', ['2026-11-09'])
    await seed(f, 'NOC', 'owner', [])
    await seed(f, 'UNK', 'owner', [])
    await seed(f, 'WAIT', 'owner', [], false)
    listed(f, 'BEH', 'OLD', 'NEW', 'NOC', 'UNK', 'WAIT')
    const { res } = await getStatus(f, { BEH: 'stored', OLD: 'gap', NEW: 'failed', NOC: 'stored', UNK: 'no-data' })
    expect(((await res.json()) as { tickers: { ticker: string; state: string; why: string | null }[] }).tickers.map((x) => [x.ticker, x.state, x.why])).toEqual([
      ['BEH', 'behind', 'nothing-new'], ['NEW', 'ok', null], ['NOC', 'no-candles', 'nothing-new'], ['OLD', 'behind', 'catching-up'],
      ['UNK', 'no-candles', 'unknown-symbol'], ['WAIT', 'backfilling', null],
    ])
  })

  test('hold: the instant and the figures of a held row, nulls for a hold made before the figures were kept, null for a row that is not held', async () => {
    const f = makeFakes()
    await seed(f, 'NEW', 'owner', ['2026-11-09'])
    await seed(f, 'OLD', 'owner', ['2026-11-09'])
    await seed(f, 'FREE', 'owner', ['2026-11-09'])
    await f.bars.priceBarRepo.tickers.hold('NEW', { compared: 120, differed: 118, factorPpm: 4_000_000, through: null })
    await f.bars.priceBarRepo.tickers.hold('OLD')
    f.bars.tickerRows.get('NEW')!.heldAt = Date.parse('2026-11-10T15:00:00Z')
    f.bars.tickerRows.get('OLD')!.heldAt = Date.parse('2026-11-08T15:00:00Z')
    listed(f, 'NEW', 'OLD', 'FREE')
    const { res } = await getStatus(f, null)
    expect(((await res.json()) as { tickers: { ticker: string; hold: unknown }[] }).tickers.map((x) => [x.ticker, x.hold])).toEqual([
      ['FREE', null],
      ['NEW', { since: '2026-11-10T15:00:00.000Z', compared: 120, differed: 118, factorPpm: 4_000_000 }],
      ['OLD', { since: '2026-11-08T15:00:00.000Z', compared: null, differed: null, factorPpm: null }],
    ])
  })

  test('a sim ticker reads source sim; a told row carries the day it is removed, any other row null', async () => {
    const f = makeFakes()
    await f.bars.priceBarRepo.tickers.useForSim('SIM', '2026-11-10')
    await seed(f, 'TOLD', 'owner', ['2026-11-09'])
    await seed(f, 'PLAIN', 'owner', ['2026-11-09'])
    await f.bars.priceBarRepo.tickers.setUse('TOLD', { usedOn: '2027-01-07', removalToldOn: '2027-03-01' })
    const { res } = await getStatus(f, null)
    expect(((await res.json()) as { tickers: { ticker: string; source: string; removeOn: string | null }[] }).tickers.map((x) => [x.ticker, x.source, x.removeOn])).toEqual([
      ['PLAIN', 'owner', null],
      ['SIM', 'sim', null],
      ['TOLD', 'owner', '2027-03-08'],
    ])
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
    t.f.settings.barTickers = 'AAA,BBB'
    t.script.answers.set('BBB', 'terms-changed')
    await t.run()
    const deps = { ...makeDeps(makeFakes()), repos: { ...t.f.repos, priceBarRepo: t.bars.priceBarRepo }, today: () => '2026-12-16' }
    const app = createApp(deps as never)
    const res = await app.request('/api/price-bars/status', { headers: await loginAs(app) })
    expect(((await res.json()) as { tickers: { ticker: string; state: string }[] }).tickers.map((x) => [x.ticker, x.state])).toEqual([['AAA', 'ok'], ['BBB', 'terms-changed']])
  })
})
