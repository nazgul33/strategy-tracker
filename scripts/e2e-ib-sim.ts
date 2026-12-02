/**
 * The Infinite Buying simulator, the last step of the candle story (e2e-bar-use.ts calls it), run through the requests of the popup and the
 * pages on the real app, on SIMC (candles collected on demand by the route) over the trading days the provider has, on the candle story's clock
 * and fake provider. The step is on the trading day after the candle use story's last day; the HTTP deps' `fetchDailyBars` is, for its length, a
 * `makeCachedBarReader` over the fake provider's daily answers with the kit's split recorder and the story's `today`, as `main.ts` wires it.
 *   1. ready and collect: both steps needed, 30 minutes then 1 hour collected (the count `price_bars` holds), both done
 *   2. a symbol the provider knows that has no candle (ZZNC): collect answers 404 no-candles and leaves no row
 *   3. a ticker that was never collected (SIMD): the sim is refused with 409 bars-not-ready and the list is as it was
 *   4. the daily prices of the range, then the sim (pool 10000.00): 200 { id }, and the ticker's last use is today
 *   5. the list and the sim: the cycles' days add up to `figures.days`, which are the trading days of the sim's range; the first 30-minute day
 *   6. every cycle's days page by page (ascending, contiguous trading days, no state, the candle size of each day), and the detail of a 1-hour
 *      day and of a 30-minute day against the stored candles
 *   7. the figures recomputed from the day rows
 *   8. delete: 204, then 404 for the sim and for a second delete
 */
import { addDays, isTradingDay, nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { roundDiv } from '../packages/core/src/money'
import { makeCachedBarReader } from '../apps/server/src/market/bars'
import { todayEt } from '../apps/server/src/wire/deps'
import { fetchDailyBarsAndSplits } from '../packages/market-data/src/yahoo'
import { dayStart, tradingDay, type Story } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const POOL_CENTS = 1_000_000

interface DayRow { date: ISODate; cycleSeq: number; candles: string; close: string | null; shares: number; cashCents: number; state?: unknown }

const tradingDaysThrough = (from: ISODate, to: ISODate): ISODate[] => {
  const days: ISODate[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) if (isTradingDay(d)) days.push(d)
  return days
}

export async function checkIbSim(s: Story): Promise<void> {
  const { c, k, repos, pool, http } = s
  const day = nextTradingDay(todayEt(k.provider.clock.at))
  const lastFinished = prevTradingDay(day)
  const from = tradingDay(1)
  const ready = async (ticker: string) => jsonOf(await c.req('GET', `/price-bars/${ticker}/ready`, undefined, c.token))
  const collect = (ticker: string, size: string) => c.req('POST', `/price-bars/${ticker}/collect`, { size }, c.token)
  const sims = async () => jsonOf(await c.req('GET', '/ib/sims', undefined, c.token))
  const simBody = (ticker: string) => ({ ticker, from, to: lastFinished, poolCents: POOL_CENTS })
  const earlier = http.fetchDailyBars
  http.fetchDailyBars = makeCachedBarReader({
    upstream: (ticker, a, b) => fetchDailyBarsAndSplits(ticker, a, b, k.provider.fetch), recordSplits: k.recordSplits, repos, today: () => todayEt(k.provider.clock.at),
  })
  try {
    await steps()
  } finally {
    http.fetchDailyBars = earlier
  }

  async function steps(): Promise<void> {
    c.ok(day > lastFinished && from < lastFinished, `the simulator step is on ${day}, after the candle use story's last day ${lastFinished}; the sim starts on ${from}`)
    s.at(day, '10:03:20')

    // ---- 1. SIMC is collected on demand
    c.ok(same(await ready('simc'), { bars30m: 'needed', bars1h: 'needed', held: false }), 'GET /api/price-bars/simc/ready: both steps are needed, not held')
    const first = await collect('simc', '30m')
    const count30m = (await k.rows('SIMC', '30m')).length
    const body30m = await jsonOf(first)
    c.ok(first.status === 200 && body30m.ok === true && body30m.count === count30m && count30m > 300, `POST /price-bars/simc/collect 30m -> 200 { ok, count: ${count30m} } (the 30-minute candles price_bars holds)`)
    const second = await collect('simc', '1h')
    const count1h = (await k.rows('SIMC', '1h')).length
    const body1h = await jsonOf(second)
    c.ok(second.status === 200 && body1h.ok === true && body1h.count === count1h && count1h > 300, `POST /price-bars/simc/collect 1h -> 200 { ok, count: ${count1h} }`)
    c.ok(same(await ready('simc'), { bars30m: 'done', bars1h: 'done', held: false }), 'GET /api/price-bars/simc/ready: both steps are done')

    // ---- 2. a symbol the provider knows with no candle
    const none = await collect('zznc', '30m')
    c.ok(none.status === 404 && (await jsonOf(none)).error === 'no-candles' && !(await s.status()).some((r) => r.ticker === 'ZZNC') && (await k.rows('ZZNC')).length === 0,
      'POST /price-bars/zznc/collect 30m -> 404 no-candles, and the status route has no row of ZZNC')

    // ---- 3. a ticker that was never collected
    const listBefore = await sims()
    const notReady = await c.req('POST', '/ib/sims', simBody('SIMD'), c.token)
    c.ok(notReady.status === 409 && (await jsonOf(notReady)).error === 'bars-not-ready', 'POST /api/ib/sims for SIMD (never collected) -> 409 bars-not-ready')
    c.ok(same(await sims(), listBefore) && same(listBefore, []), 'GET /api/ib/sims is as it was: no simulation')

    // ---- 4. the daily prices, then the sim
    const prices = await c.req('POST', '/ib/sims/daily-prices', { ticker: 'SIMC', from, to: lastFinished }, c.token)
    const priced = await jsonOf(prices)
    c.ok(prices.status === 200 && priced.ok === true && priced.count > 0, `POST /api/ib/sims/daily-prices SIMC ${from}..${lastFinished} -> 200 { ok, count: ${priced.count} }`)
    const made = await c.req('POST', '/ib/sims', simBody('SIMC'), c.token)
    const { id } = await jsonOf(made)
    c.ok(made.status === 200 && Number.isInteger(id), `POST /api/ib/sims SIMC ${from}..${lastFinished}, pool 10000.00 -> 200 { id: ${id} }`)
    c.ok((await repos.priceBarRepo.status()).find((r) => r.ticker === 'SIMC')?.simUsedOn === day, `the ticker's last use by a simulation is still the story's today, ${day}, after the sim (its own write is pinned by http-ib-sims.test.ts)`)

    // ---- 5. the list and the sim
    const listed = await sims()
    c.ok(listed.length === 1 && listed[0].id === id && listed[0].ticker === 'SIMC' && listed[0].poolCents === POOL_CENTS, 'GET /api/ib/sims lists the simulation first')
    const read = await jsonOf(await c.req('GET', `/ib/sims/${id}`, undefined, c.token))
    const cycles: { seq: number; days: number; surplusCents: number }[] = read.cycles
    const f = read.figures
    const range = tradingDaysThrough(read.firstDay, read.lastDay)
    c.ok(read.stopReason === null && read.firstDay >= from && read.lastDay === lastFinished, `the sim ran from ${read.firstDay} through ${read.lastDay} (no stop), the last finished day`)
    c.ok(cycles.reduce((n, x) => n + x.days, 0) === f.days && f.days === range.length && f.cycles === cycles.length && f.days > 100,
      `the cycles' days (${cycles.map((x) => x.days).join(' + ')}) are figures.days ${f.days}, the trading days from ${read.firstDay} through ${read.lastDay}; figures.cycles ${f.cycles}`)
    const stored30 = (await k.rows('SIMC', '30m')).filter((r) => r.tradeDate >= read.firstDay).map((r) => r.tradeDate).sort()[0]
    c.ok(stored30 !== undefined && f.first30mDay === stored30 && read.firstDay < stored30, `first30mDay ${f.first30mDay} is the oldest stored 30-minute day of SIMC on or after ${read.firstDay}, which is before it`)

    // ---- 6. every cycle's days, page by page
    const days: DayRow[] = []
    for (const cycle of cycles) {
      const rows: DayRow[] = []
      for (let offset = 0; ; offset += 10) {
        const page = await jsonOf(await c.req('GET', `/ib/sims/${id}/cycles/${cycle.seq}/days?offset=${offset}`, undefined, c.token))
        rows.push(...page.days)
        c.ok(page.total === cycle.days && page.days.length === Math.min(10, cycle.days - offset), `cycle ${cycle.seq}, offset ${offset}: ${page.days.length} days of ${page.total}`)
        if (rows.length >= page.total) break
      }
      c.ok(rows.length === cycle.days && rows.every((r) => r.cycleSeq === cycle.seq), `cycle ${cycle.seq} has its ${cycle.days} days, all of its own`)
      days.push(...rows)
    }
    c.ok(same(days.map((d) => d.date), range) && days.every((d) => !('state' in d) && !('stateJson' in d)),
      'the days of all cycles, in order, are the contiguous trading days of the sim, and none carries a state')
    c.ok(days.every((d) => d.candles === (d.date < f.first30mDay ? '1h' : '30m')), `a day before ${f.first30mDay} has 1-hour candles and every day from it 30-minute ones`)

    const detail = async (date: ISODate) => jsonOf(await c.req('GET', `/ib/sims/${id}/days/${date}`, undefined, c.token))
    const hourDay = days.find((d) => d.candles === '1h')!.date
    const halfDay = days.at(-1)!.date
    const [open1h] = (await pool.query('SELECT `open` FROM price_bars WHERE ticker = ? AND bar_size = ? AND start_at = ?', ['SIMC', '1h', dayStart(hourDay)])) as [{ open: unknown }[], unknown]
    const close30m = (await k.rows('SIMC', '30m')).find((r) => r.startAt === dayStart(halfDay))
    for (const [date, expected, what] of [[hourDay, String(open1h[0]!.open), 'the open of its 04:00 1-hour candle'], [halfDay, String(close30m!.close), 'the close of its 04:00 30-minute candle']] as const) {
      const d = await detail(date)
      const rows: { side: string; type: string; kind: string; price: string | null; shares: number }[] = d.assumed.rows
      const view = d.orders.map((o: { side: string; type: string; kind: string; price: string | null; shares: number }) => ({ side: o.side, type: o.type, kind: o.kind, price: o.price, shares: o.shares }))
      c.ok(d.state.ref.price === expected && d.state.ref.source === 'premarket' && d.refPrice === expected, `${date}: the reference price is ${what}: ${expected}`)
      c.ok(d.orders.length > 0 && same(view, rows.map((r) => ({ side: r.side, type: r.type, kind: r.kind, price: r.price, shares: r.shares }))) && d.state.date === date,
        `${date}: the ${d.orders.length} orders are the rows the day's assumption judged, and the state is the plan's`)
    }

    // ---- 7. the figures from the day rows
    const last = days.at(-1)!
    const newestClose = BigInt(days.findLast((d) => d.close !== null)!.close!)
    const endValue = last.cashCents + cycles.find((x) => x.seq === last.cycleSeq)!.surplusCents + Number(roundDiv(newestClose * BigInt(last.shares), 100n))
    c.ok(f.endValueCents === endValue && f.resultCents === endValue - POOL_CENTS, `endValueCents ${f.endValueCents} is the last day's cash, its cycle's surplus and its shares at the newest close; resultCents ${f.resultCents} is that less the pool`)

    // ---- 8. delete
    const del = await c.req('DELETE', `/ib/sims/${id}`, undefined, c.token)
    c.ok(del.status === 204, 'DELETE /api/ib/sims/:id -> 204')
    c.ok((await c.req('GET', `/ib/sims/${id}`, undefined, c.token)).status === 404 && (await c.req('DELETE', `/ib/sims/${id}`, undefined, c.token)).status === 404 && same(await sims(), []),
      'GET of the deleted sim -> 404, a second DELETE -> 404, and the list is empty')
    c.ok(k.provider.violations.length === 0, 'every request of the simulator step asked for events=splits, and every candles request for includePrePost=true')
  }
}
