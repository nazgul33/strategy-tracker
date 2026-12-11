/**
 * Shared plumbing of the intraday candles e2e step (e2e-price-bars.ts, e2e-price-bars-more.ts): a fake price provider that answers
 * the chart endpoint through the injectable `fetch` (30-minute and 1-hour candles with the session windows, the daily bars the split
 * recorder and guard 3 ask for, the splits it knows), the script's own clock, and the reads of `price_bars` that neither the
 * repository nor the status route show (session, volume, one row at a time).
 * The days are New York time (EST, UTC-5, until 2027-03-13; EDT, UTC-4, from 2027-03-14): every price is an even number of cents, so that a
 * 2-for-1 split halves it exactly. The provider has 210 trading days from 2027-01-19, so that a clock can move far past the first stories (the split calendar story of e2e-split-calendar.ts lives on the days after the holds step's, and the candle use story of e2e-bar-use.ts on those after it, up to 113 calendar days on).
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { fetchDailyBarsAndSplits } from '../packages/market-data/src/yahoo'
import { t } from '../packages/telegram/src/i18n'
import type { getRepos } from '../apps/server/src/db/repos'
import { makeSplitRecorder } from '../apps/server/src/market/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { todayEt } from '../apps/server/src/wire/deps'
import { makePriceBarsDeps } from '../apps/server/src/wire/price-bars'
import { cycleStartsOf } from '../apps/server/src/wire/split-cycles'
import { makeSplitNotice } from '../apps/server/src/wire/split-notice'
import type { PriceBarsCounts } from '../apps/server/src/pipeline/price-bars'
import type { E2eCtx } from './e2e-ctx'
import type { SeededRepos } from '../apps/server/test/price-seed'

export type Repos = SeededRepos<ReturnType<typeof getRepos>>
export type Pool = { query(sql: string, values?: unknown[]): Promise<unknown> }

export const TICKER = 'CNDA' // the ticker of a mean-reversion run
export const T: ISODate = '2027-02-02' // Tuesday: the day of the first steps
export const P: ISODate = prevTradingDay(T)
export const T1: ISODate = nextTradingDay(T)
export const T2: ISODate = nextTradingDay(T1)
export const HOLIDAY: ISODate = '2027-02-15' // Presidents' Day
const FIRST: ISODate = '2027-01-19' // the first day the provider has candles for

const DAYS: ISODate[] = [FIRST]
while (DAYS.length < 210) DAYS.push(nextTradingDay(DAYS.at(-1)!))
/** The n-th trading day the provider has candles for (0 is 2027-01-19). */
export const tradingDay = (n: number): ISODate => DAYS[n]!
/** New York's offset from UTC in hours on `date` (daylight saving time from 2027-03-14 to 2027-11-06). */
const offsetHours = (date: ISODate): number => (date >= '2027-03-14' && date < '2027-11-07' ? 4 : 5)
// IBCN and IBSC are the tickers of the Infinite Buying candles stories (e2e-ib-candles-kit.ts, e2e-ib-safe-candles-kit.ts): their candles come from `shapes`, their base only makes the symbol known
const BASE: Record<string, number> = { CNDA: 200, CNDB: 300, CNDC: 150, CNDD: 50, CNDE: 120, SPA: 210, SPB: 310, SPC: 160, SPD: 60, SPE: 130, SRA: 140, SRB: 170, SIMA: 220, SIMB: 320, SIMC: 240, IBCN: 9, IBSC: 9, CHLT: 180 }
// a symbol the provider knows that has no candle in the range: a 200 whose result has no `timestamp` (the fixture intraday-30m-no-rows), as the Infinite Buying simulator's collect step needs it
const NO_CANDLES = 'ZZNC'
// session windows in seconds after 04:00 New York: pre 04:00-09:30, regular 09:30-16:00, post 16:00-20:00
const WINDOWS: [string, number, number][] = [['pre', 0, 19_800], ['regular', 19_800, 43_200], ['post', 43_200, 57_600]]
const SIZE: Record<string, number> = { '30m': 1800, '1h': 3600 }

/** 04:00 New York of `date`, in epoch seconds. */
export const dayStart = (date: ISODate): number => Date.parse(`${date}T00:00:00Z`) / 1000 + (4 + offsetHours(date)) * 3600
/** The start of the candle at New York wall time `hhmm` of `date`. */
export const slotAt = (date: ISODate, hhmm: string): number => dayStart(date) + ((Number(hhmm.slice(0, 2)) - 4) * 60 + Number(hhmm.slice(3))) * 60

export interface Request { ticker: string; interval: string; range: string | null }
export interface Provider {
  fetch: typeof fetch
  /** every request, in order */
  requests: Request[]
  /** what a request lacked that the collector must send (`includePrePost=true` for candles, `events=splits` for every chart request) */
  violations: string[]
  /** candles left out of an answer, by `${ticker}@${startAt}` */
  omit: Set<string>
  /** cents added to the close and high of a candle, by `${ticker}@${startAt}` */
  bump: Map<string, number>
  /** the splits the provider knows: it reports each one inside the range of an answer and adjusts every earlier price for it */
  splits: Map<string, { date: ISODate; numerator: number; denominator: number }[]>
  /** prices of the days before `before` answered times `factor`, with no split event: the provider changed its terms unannounced */
  scale: Map<string, { before: ISODate; factor: number }>
  /** splits the provider reports with no effect on its prices (the prices already answer in the new terms, see `scale`) */
  announced: Map<string, { date: ISODate; numerator: number; denominator: number }[]>
  /** the price of a ticker's candle in cents, chosen by the story instead of the formula: `undefined` leaves the formula (close, and high, which is 4 cents over it when none is given) */
  shapes: Map<string, (date: ISODate, startAt: number) => { close: number; high?: number } | undefined>
  /** tickers whose every chart request is answered 500 (the provider is failing for them) */
  fail: Set<string>
  clock: { at: Date }
}

export const priceCents = (ticker: string, date: ISODate, startAt: number, bump: number): number =>
  BASE[ticker]! * 100 + DAYS.indexOf(date) * 40 + ((startAt - dayStart(date)) / 1800) * 4 + bump

/** `now`: a clock of the caller's, which the provider then follows (a story that owns another clock); without it the provider has the `clock` of its own. */
export function makeProvider(now?: () => Date): Provider {
  const own = { at: new Date(0) }
  const p: Provider = {
    fetch: undefined as never, requests: [], violations: [], omit: new Set(), bump: new Map(), splits: new Map(), scale: new Map(), announced: new Map(), shapes: new Map(), fail: new Set(),
    clock: now === undefined ? own : { get at() { return now() }, set at(v: Date) { own.at = v } },
  }
  /** What a share of `date` is worth in the provider's terms, divided by this; volumes are multiplied by it. */
  const ratioAfter = (ticker: string, date: ISODate) => (p.splits.get(ticker) ?? []).filter((s) => s.date > date).reduce((r, s) => (r * s.numerator) / s.denominator, 1)
  const factorOf = (ticker: string, date: ISODate) => { const s = p.scale.get(ticker); return s && date < s.before ? s.factor : 1 }
  const reported = (ticker: string, from: ISODate, to: ISODate) => Object.fromEntries([...(p.splits.get(ticker) ?? []), ...(p.announced.get(ticker) ?? [])].filter((s) => from <= s.date && s.date <= to)
    .map((s) => [String(dayStart(s.date) + 19_800), { date: dayStart(s.date) + 19_800, numerator: s.numerator, denominator: s.denominator, splitRatio: `${s.numerator}:${s.denominator}` }]))
  const quote = () => ({ open: [] as number[], high: [] as number[], low: [] as number[], close: [] as number[], volume: [] as number[] })
  const body = (json: unknown) => new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } })

  function intraday(ticker: string, interval: string, range: string): unknown {
    const nowSec = Math.floor(p.clock.at.getTime() / 1000)
    const today = todayEt(p.clock.at)
    const upto = DAYS.filter((d) => d <= today)
    const days = range === '5d' ? upto.slice(-5) : range === '60d' ? upto.slice(-60) : upto
    const ts: number[] = []
    const q = quote()
    const push = (at: number, o: number, h: number, l: number, c: number, v: number) => { ts.push(at); q.open.push(o); q.high.push(h); q.low.push(l); q.close.push(c); q.volume.push(v) }
    const periods: Record<string, unknown[][]> = { pre: [], regular: [], post: [] }
    for (const d of days) {
      const base = dayStart(d)
      // the provider cuts the answer for a day before today at 00:00 UTC, which is 19:00 New York in winter
      const cutoff = Date.parse(`${d}T00:00:00Z`) / 1000 + 86_400
      const k = ratioAfter(ticker, d)
      for (const [session, a, b] of WINDOWS) {
        periods[session]!.push([{ timezone: offsetHours(d) === 4 ? 'EDT' : 'EST', start: base + a, end: base + b, gmtoffset: -offsetHours(d) * 3600 }])
        for (let s = base + a; s < base + b; s += SIZE[interval]!) {
          if (d === today ? s > nowSec : s >= cutoff) continue
          if (p.omit.has(`${ticker}@${s}`)) continue
          const shaped = p.shapes.get(ticker)?.(d, s)
          const c = shaped?.close ?? priceCents(ticker, d, s, p.bump.get(`${ticker}@${s}`) ?? 0)
          const f = factorOf(ticker, d) / k / 100
          push(s, (c - 2) * f, (shaped?.high ?? c + 4) * f, (c - 4) * f, c * f, session === 'regular' ? Math.round((1000 + ((s - base) / 1800) * 10) * k) : 0)
        }
      }
      // while a candle forms the answer holds one more row, stamped with the current second
      const window = d === today ? WINDOWS.find(([, a, b]) => base + a <= nowSec && nowSec < base + b) : undefined
      if (window && (nowSec - base - window[1]) % SIZE[interval]! !== 0) {
        const c = (priceCents(ticker, d, base + Math.floor((nowSec - base) / 1800) * 1800, 0) * factorOf(ticker, d)) / k / 100
        push(nowSec, c, c, c, c, 0)
      }
    }
    const events = reported(ticker, days[0]!, days.at(-1)!)
    return { chart: { result: [{ meta: { symbol: ticker, tradingPeriods: periods }, timestamp: ts, indicators: { quote: [q] }, ...(Object.keys(events).length ? { events: { splits: events } } : {}) }], error: null } }
  }

  function daily(ticker: string, url: URL): unknown {
    const from = new Date(Number(url.searchParams.get('period1')) * 1000).toISOString().slice(0, 10)
    const to = new Date((Number(url.searchParams.get('period2')) - 86_400) * 1000).toISOString().slice(0, 10)
    const days = DAYS.filter((d) => from <= d && d <= to && d <= todayEt(p.clock.at))
    const q = quote()
    for (const d of days) {
      const c = ((BASE[ticker]! * 100 + DAYS.indexOf(d) * 40) * factorOf(ticker, d)) / ratioAfter(ticker, d) / 100
      for (const k of ['open', 'high', 'low', 'close'] as const) q[k].push(c)
      q.volume.push(1_000_000)
    }
    const events = reported(ticker, from, to)
    return { chart: { result: [{ meta: { symbol: ticker }, timestamp: days.map((d) => dayStart(d) + 19_800), indicators: { quote: [q] }, ...(Object.keys(events).length ? { events: { splits: events } } : {}) }], error: null } }
  }

  p.fetch = (async (input: unknown) => {
    const url = new URL(String(input))
    const ticker = decodeURIComponent(url.pathname.split('/').at(-1)!)
    const interval = url.searchParams.get('interval')!
    p.requests.push({ ticker, interval: interval === '1d' ? '1d' : interval, range: url.searchParams.get('range') })
    if (url.searchParams.get('events') !== 'splits') p.violations.push(`${ticker} ${interval}: the request has no events=splits`)
    if (interval !== '1d' && url.searchParams.get('includePrePost') !== 'true') p.violations.push(`${ticker} ${interval}: the request has no includePrePost=true`)
    if (p.fail.has(ticker)) return new Response('Internal Server Error', { status: 500 })
    if (ticker === NO_CANDLES) return body({ chart: { result: [{ meta: { symbol: ticker }, indicators: { quote: [quote()] } }], error: null } })
    if (BASE[ticker] === undefined) return new Response(JSON.stringify({ chart: { result: null, error: { code: 'Not Found', description: 'No data found' } } }), { status: 404 })
    return body(interval === '1d' ? daily(ticker, url) : intraday(ticker, interval, url.searchParams.get('range')!))
  }) as typeof fetch
  return p
}

/** A run repository whose list holds only the runs `keep` says yes to: a story's candle job collects its own tickers and no other story's. */
export const only = <R extends { list(): Promise<any[]> }>(repo: R, keep: (r: any) => boolean): R => Object.create(repo, { list: { value: async () => (await repo.list()).filter(keep) } })

/** New York wall time `hms` of `date` as an instant. */
export const etInstant = (date: ISODate, hms: string): Date => new Date(Date.parse(`${date}T${hms}Z`) + offsetHours(date) * 3_600_000)

/** What the step wires: the clock, the sends it records, and the job's dependencies over the fake provider and the real repositories. */
export function makeKit(dayDeps: DayDeps, repos: Repos, pool: Pool) {
  const provider = makeProvider()
  const sends: string[] = []
  const now = () => provider.clock.at
  const today = () => todayEt(provider.clock.at)
  const send = async (_chat: string, text: string) => { sends.push(text) }
  // The step is about its own tickers: the run lists the job reads hold the mean-reversion run of TICKER only.
  const dayRepos = { ...dayDeps.repos, runRepo: only(dayDeps.repos.runRepo, (r) => r.ticker === TICKER), vrRunRepo: only(dayDeps.repos.vrRunRepo, () => false), ibRunRepo: only(dayDeps.repos.ibRunRepo, () => false) }
  const recordSplits = makeSplitRecorder({
    fetchBars: (ticker, from, to) => fetchDailyBarsAndSplits(ticker, from, to, provider.fetch),
    repos,
    today,
    cycleStarts: cycleStartsOf(repos),
    onRecorded: makeSplitNotice({ repos, allowedChatIds: dayDeps.allowedChatIds, send, lang: 'en', now }),
  })
  const deps: DayDeps = {
    ...dayDeps, repos: dayRepos, now, today, send,
    priceBars: makePriceBarsDeps({ repos, recordSplits, today, now, fetchImpl: provider.fetch }),
  }
  const rows = async (ticker: string, size?: string): Promise<{ size: string; startAt: number; tradeDate: string; session: string; close: number; volume: number }[]> => {
    const [found] = (await pool.query('SELECT bar_size, start_at, trade_date, session, close, volume FROM price_bars WHERE ticker = ? AND (? IS NULL OR bar_size = ?) ORDER BY bar_size, start_at', [ticker, size ?? null, size ?? null])) as [any[], unknown]
    return found.map((r) => ({ size: r.bar_size, startAt: Number(r.start_at), tradeDate: r.trade_date, session: r.session, close: Number(r.close), volume: Number(r.volume) }))
  }
  return {
    provider, sends, deps, rows, recordSplits,
    /** Moves the clock to New York wall time `hms` of `date`. */
    at: (date: ISODate, hms: string): void => { provider.clock.at = etInstant(date, hms) },
    /** The requests the provider has answered since `from` (an index of `provider.requests`), as `TICKER interval range`. */
    since: (from: number): string[] => provider.requests.slice(from).map((r) => [r.ticker, r.interval, r.range].filter(Boolean).join(' ')),
    notice: (kind: 'behind' | 'terms-changed' | 'no-candles', tickers: string): string => t(`bars-${kind}`, 'en', { tickers }),
  }
}
export type Kit = ReturnType<typeof makeKit>

/** A row of the status route. */
export interface StatusRow {
  ticker: string; source: string; count30m: number; count1h: number; oldest30m: string | null; newest30m: string | null; state: string
  why: string | null
  explanation: string | null
  /** the day the ticker's candles are removed, once the owner was told (null before) */
  removeOn: string | null
  hold: { since: string; compared: number | null; differed: number | null; factorPpm: number | null } | null
}

/** What a step module gets: the kit and the story's own helpers (clock on the kit and on the HTTP deps, one run, the status route). */
export interface Story {
  c: E2eCtx
  k: Kit
  repos: Repos
  pool: Pool
  /** The HTTP deps the story's requests go through (a step may swap one dependency for its length). */
  http: HttpDeps
  at(date: ISODate, hms: string): void
  run(): Promise<PriceBarsCounts>
  /** The status route as a restarted server answers it: a router built anew (the newest outcomes are stored, so it answers as the normal one does). */
  restartedStatus(): Promise<StatusRow[]>
  /** GET /api/price-bars/status; every state it shows is remembered in `seen`. */
  status(): Promise<StatusRow[]>
  seen: Set<string>
  /** PUT /api/settings with this list of extra tickers; the status code. */
  setTickers(list: string): Promise<number>
}
export const iso = (seconds: number): string => new Date(seconds * 1000).toISOString()
/** The stored daily close of the fake provider before any split, in myriadths. */
export const dailyClose = (ticker: string, date: ISODate): bigint => BigInt((BASE[ticker]! * 100 + DAYS.indexOf(date) * 40) * 100)
export const daysBetween = (from: ISODate, to: ISODate): ISODate[] => DAYS.filter((d) => from <= d && d <= to)
