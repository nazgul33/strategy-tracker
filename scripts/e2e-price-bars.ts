/**
 * Intraday candles step of the operator e2e, on tickers of its own (CNDA of a mean-reversion run; CNDB, CNDC, CNDE and CNDD of the owner's
 * list) over the trading days from Tuesday 2027-02-02, with its own clock (the job's and the HTTP deps') and a fake price provider
 * behind the real collector, repositories and split recorder (e2e-price-bars-kit.ts). The first run collects the finished candles
 * of the morning and leaves the forming one and the live row; the second stores the next candle, takes a late print, leaves a past
 * day's candle alone and fills a missing one in; a list from the settings route adds tickers (three new ones: the cap of two backfills a run); the later steps (e2e-price-bars-more.ts)
 * are a provider's split, candles that come back in other terms, a ticker that fell behind and a closed day.
 */
import { runPriceBars } from '../apps/server/src/pipeline/price-bars'
import { priceBarsRouter } from '../apps/server/src/http/routes/price-bars'
import { SPLIT_CALENDAR_READ_AT } from '../apps/server/src/domain/split-calendar-read'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { checkPriceBarsMore } from './e2e-price-bars-more'
import { dailyClose, daysBetween, iso, makeKit, P, slotAt, T, TICKER, type Pool, type Repos, type Story } from './e2e-price-bars-kit'
import { jsonOf, type E2eCtx } from './e2e-ctx'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkPriceBars(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool): Promise<void> {
  const k = makeKit(dayDeps, repos, pool)
  const realToday = http.today
  const realNow = http.now
  // The collect route of the candle use story (e2e-bar-use.ts), wired as main.ts wires it: the job's own collector, over the fake provider.
  http.collectBars = k.deps.priceBars!.collect
  http.morningIdle = async () => {}
  const story: Story = {
    c, k, repos, pool, http,
    seen: new Set<string>(),
    at: (date, hms) => { k.at(date, hms); http.today = () => date; http.now = () => k.provider.clock.at },
    run: async () => {
      const res = await runPriceBars(k.deps)
      if (typeof res === 'string') throw new Error(`E2E FAILED: the candle run answered '${res}'`)
      if (k.provider.violations.length > 0) throw new Error(`E2E FAILED: the collector asked the provider wrongly: ${k.provider.violations.join('; ')}`)
      return res
    },
    status: async () => {
      const res = await c.req('GET', '/price-bars/status', undefined, c.token)
      c.ok(res.status === 200, 'GET /api/price-bars/status -> 200')
      const { tickers } = await jsonOf(res)
      for (const r of tickers) story.seen.add(r.state)
      return tickers
    },
    restartedStatus: async () => {
      const res = await priceBarsRouter(http, () => null).request('/price-bars/status')
      c.ok(res.status === 200, 'GET /api/price-bars/status after a restart -> 200')
      const { tickers } = await jsonOf(res)
      for (const r of tickers) story.seen.add(r.state)
      return tickers
    },
    setTickers: async (list) => (await c.req('PUT', '/settings', { barTickers: list }, c.token)).status,
  }
  try {
    // A direct write to the settings (the story's only one before its first step): no read of the split calendar is on record, whatever ran before
    // (the Infinite Buying half reads it), so that a split's announcement has no "not on the split calendar" line until this story's own reads.
    await repos.settingsRepo.set(SPLIT_CALENDAR_READ_AT, '')
    const created = await c.req('POST', '/runs', { name: 'E2E candles', ticker: TICKER, poolCents: 100_000, costPpm: 1_000 }, c.token)
    c.ok(created.status === 201, `POST /api/runs ${TICKER} -> 201: the candles of a run's ticker are collected`)
    c.ok((await story.status()).length === 0, 'status route before any run: no ticker')
    // one candle of the previous day is missing from the provider's answers at first
    k.provider.omit.add(`${TICKER}@${slotAt(P, '12:00')}`)

    // ---- 1. 10:03: the finished candles of the morning; the forming one and the live row are left out
    story.at(T, '10:03:20')
    const r1 = await story.run()
    c.ok(r1.tickers === 1 && r1.stored === 1 && r1.failed === 0 && r1.held === 0 && r1.backfilled === 1 && r1.outcomes[TICKER] === 'stored',
      `run at 10:03: ${TICKER} stored and backfilled: ${JSON.stringify(r1)}`)
    c.ok(same(k.since(0), [`${TICKER} 30m 60d`, `${TICKER} 1h 730d`]), `a first run asks for 60 days of 30-minute and 730 days of 1-hour candles: ${k.since(0)}`)
    const today1 = (await k.rows(TICKER, '30m')).filter((r) => r.tradeDate === T)
    c.ok(same(today1.map((r) => r.startAt), [...Array.from({ length: 11 }, (_, i) => slotAt(T, '04:00') + i * 1800), slotAt(T, '09:30')]),
      'the 12 candles of the morning are stored (04:00 to 09:30): the 10:00 candle that is forming and the live row stamped 10:03:20 are not')
    c.ok(today1.slice(0, 11).every((r) => r.session === 'pre' && r.volume === 0) && today1[11]!.session === 'regular' && today1[11]!.volume > 0, 'sessions: 11 pre-market candles with volume 0, then the first regular one')
    c.ok(k.sends.length === 0, 'no message: nothing is behind')
    const rows1 = await story.status()
    c.ok(same(rows1.map((r) => [r.ticker, r.source, r.count30m, r.count1h, r.oldest30m, r.newest30m, r.state]),
      [[TICKER, 'run', 311, 166, iso(slotAt('2027-01-19', '04:00')), iso(slotAt(T, '09:30')), 'ok']]),
    `status route: ${TICKER} of a run, 311 candles of 30 minutes (ten past days of 30, one missing, and the 12 of the morning) and 166 of 1 hour: ${JSON.stringify(rows1)}`)
    const marks = await repos.priceBarRepo.tickers.get(TICKER)
    c.ok(marks?.backfilled30m === true && marks.backfilled1h === true, 'both backfills are marked')

    // ---- 2. 10:33: the 10:00 candle; a late print over the 09:30 candle; yesterday's candle is not overwritten, a missing one is filled in
    const lateKey = slotAt(T, '09:30')
    const pastKey = slotAt(P, '11:00')
    const before2 = await repos.priceBarRepo.closesOn(TICKER, '30m', [lateKey, pastKey])
    k.provider.bump.set(`${TICKER}@${lateKey}`, 50) // the 09:30 candle closes 0.50 higher
    k.provider.bump.set(`${TICKER}@${pastKey}`, 10) // yesterday's 11:00 candle comes back 0.10 higher
    k.provider.omit.delete(`${TICKER}@${slotAt(P, '12:00')}`)
    story.at(T, '10:33:20')
    const asked = k.provider.requests.length
    const r2 = await story.run()
    c.ok(r2.stored === 1 && r2.backfilled === 0 && same(k.since(asked), [`${TICKER} 30m 5d`]), `run at 10:33: one request of 5 days, no backfill: ${JSON.stringify(r2)} ${k.since(asked)}`)
    const after2 = await repos.priceBarRepo.closesOn(TICKER, '30m', [lateKey, pastKey, slotAt(T, '10:00'), slotAt(P, '12:00')])
    c.ok(after2.get(lateKey) === before2.get(lateKey)! + 5000n, `the late print overwrites today's 09:30 candle (close +0.50 = +5000 myriadths): ${before2.get(lateKey)} -> ${after2.get(lateKey)}`)
    c.ok(after2.get(pastKey) === before2.get(pastKey), `yesterday's 11:00 candle is not overwritten by its answer 0.10 higher: stays ${before2.get(pastKey)}`)
    c.ok(after2.has(slotAt(T, '10:00')) && after2.has(slotAt(P, '12:00')), "the 10:00 candle is stored now, and yesterday's missing 12:00 candle is filled in")
    c.ok((await story.status())[0]!.count30m === 313 && (await k.rows(TICKER, '30m')).filter((r) => r.tradeDate === T).length === 13, '313 candles of 30 minutes: 13 of today, the 09:30 candle once')

    // ---- 3. tickers from the owner's list, next to the run's
    c.ok((await story.setTickers('cndb, cndc\ncnde cndb')) === 200, "PUT /api/settings barTickers 'cndb, cndc\\ncnde cndb' -> 200")
    c.ok(same((await jsonOf(await c.req('GET', '/settings', undefined, c.token))).barTickers, ['CNDB', 'CNDC', 'CNDE']), 'GET /api/settings: ["CNDB","CNDC","CNDE"], upper case, once each')
    const bad = await c.req('PUT', '/settings', { barTickers: 'AAPL, bad!' }, c.token)
    c.ok(bad.status === 400 && (await jsonOf(bad)).error === 'invalid barTickers', "an invalid list ('bad!') -> 400 invalid barTickers")
    c.ok(same((await jsonOf(await c.req('GET', '/settings', undefined, c.token))).barTickers, ['CNDB', 'CNDC', 'CNDE']) && !(await story.status()).some((r) => r.ticker === 'AAPL'), 'the list stays as it was and nothing is stored for the refused tickers')
    // daily prices of CNDB before the split of step 4, so that the split recorder refreshes (and announces) them
    await repos.priceHistoryRepo.upsertMany(daysBetween('2027-01-19', P).map((d) => ({ ticker: 'CNDB', tradeDate: d, close: dailyClose('CNDB', d) })))
    story.at(T, '11:03:20')
    const asked3 = k.provider.requests.length
    const r3 = await story.run()
    c.ok(r3.tickers === 4 && r3.stored === 4 && r3.backfilled === 2 && same(Object.keys(r3.outcomes), [TICKER, 'CNDB', 'CNDC', 'CNDE']), `run at 11:03: the run's ticker first, then the list: ${JSON.stringify(r3)}`)
    c.ok(same(k.since(asked3), [`${TICKER} 30m 5d`, 'CNDB 30m 60d', 'CNDB 1h 730d', 'CNDC 30m 60d', 'CNDC 1h 730d', 'CNDE 30m 5d']),
      `the cap: of three new tickers two are backfilled in one run (CNDB, CNDC), the third (CNDE) gets 5 days only: ${k.since(asked3)}`)
    const rows3 = await story.status()
    c.ok(same(rows3.map((r) => [r.ticker, r.source, r.count30m, r.count1h, r.state]), [[TICKER, 'run', 314, 166, 'ok'], ['CNDB', 'owner', 314, 167, 'ok'], ['CNDC', 'owner', 314, 167, 'ok'], ['CNDE', 'owner', 134, 0, 'backfilling']]),
      `status route: CNDA of a run, CNDB and CNDC of the owner ok, CNDE (5 days: 4 past days of 30 and 14 of today) filling in history: ${JSON.stringify(rows3)}`)

    c.ok((await repos.priceBarRepo.tickers.get('CNDE'))?.backfilled30m === false, 'CNDE has no backfill mark yet: it waits for the next run')
    await checkPriceBarsMore(story)
  } finally {
    http.today = realToday
    http.now = realNow
    http.collectBars = undefined
    http.morningIdle = undefined
  }
}
