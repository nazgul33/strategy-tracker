/**
 * Shared plumbing of the closes story (e2e-closes.ts): the four tickers, a fake price provider that answers the ten sessions ending at the
 * clock's last finished session from a per-ticker price table (a ticker whose fail switch is on throws) and logs every request, the story's own
 * clock, the seeded closes and the capture of the `[closes] changed` log lines.
 * The days are New York time in EDT (UTC-4): 2027-09-20 to 2027-10-01 are the seeded sessions, the story's days are 2027-10-04 to 2027-10-07.
 */
import type { ISODate } from '../packages/calendar/src/index'
import { isTradingDay, prevTradingDay } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import type { getRepos } from '../apps/server/src/db/repos'
import type { HttpDeps } from '../apps/server/src/http/app'
import { tradingDaysEnding } from '../apps/server/src/pipeline/close-tickers'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { etTime, todayEt } from '../apps/server/src/wire/deps'
import { etInstant, only } from './e2e-price-bars-kit'
import type { SeededRepos } from '../apps/server/test/price-seed'

export type Repos = SeededRepos<ReturnType<typeof getRepos>>

export const GA = 'CLGA' // an active mean-reversion run
export const HT = 'CLHT' // a paused mean-reversion run whose provider fails all story
export const PA = 'CLPA' // a paused VR run
export const CL = 'CLCL' // an IB run, closed on the second story day
export const MINE = [GA, HT, PA, CL]
/** The price of every session of a ticker unless the story sets one. */
const BASE: Record<string, string> = { [GA]: '10.00', [HT]: '30.00', [PA]: '20.00', [CL]: '10.00' }

export const usd = (v: string): bigint => parseUsd(v)
/** The ten seeded sessions, 2027-09-20 to 2027-10-01. */
export const SEEDED: ISODate[] = tradingDaysEnding('2027-10-01', 10)

export function makeClosesKit(dayDeps: DayDeps, http: HttpDeps, repos: Repos) {
  const clock = { at: etInstant('2027-10-04', '07:00:00') }
  const prices = new Map<string, Map<ISODate, string>>()
  const failing = new Set<string>([HT])
  const requests: string[] = []
  const priceOf = (ticker: string, date: ISODate): string => prices.get(ticker)?.get(date) ?? BASE[ticker]!
  /** The last session that has finished at the clock: today's from 16:30 on, else the previous trading day's. */
  const lastFinished = (): ISODate => {
    const today = todayEt(clock.at)
    return isTradingDay(today) && etTime(clock.at) >= '16:30' ? today : prevTradingDay(today)
  }
  const now = (): Date => clock.at
  const today = (): ISODate => todayEt(clock.at)
  const deps: DayDeps = {
    ...dayDeps,
    repos: {
      ...dayDeps.repos,
      runRepo: only(dayDeps.repos.runRepo, (r) => MINE.includes(r.ticker)),
      vrRunRepo: only(dayDeps.repos.vrRunRepo, (r) => MINE.includes(r.ticker)),
      ibRunRepo: only(dayDeps.repos.ibRunRepo, (r) => MINE.includes(r.ticker)),
    },
    now, today,
    fetchLastClose: async (ticker) => {
      requests.push(ticker)
      if (failing.has(ticker)) throw new Error(`${ticker}: the provider has no answer`)
      const bars = tradingDaysEnding(lastFinished(), 10).map((date) => ({ date, close: usd(priceOf(ticker, date)), high: null }))
      const newest = bars.at(-1)!
      return { date: newest.date, close: newest.close, bars, splits: [] }
    },
    persistClose: (t, d, c, h) => repos.priceHistoryRepo.upsertClose({ ticker: t, tradeDate: d, close: c, high: h }),
    persistMissingCloses: (t, rows) => repos.priceHistoryRepo.insertMissingCloses(t, rows),
    storedCloseDates: async (t, from) => (await repos.priceHistoryRepo.listForTicker(t, from)).map((r) => r.tradeDate),
    latestStoredCloseDate: (t) => repos.priceHistoryRepo.latestDate(t),
  }
  const realLog = console.log
  const changed: string[] = []

  return {
    deps, requests, changed, now,
    /** Moves the clock (and the HTTP deps' clock) to New York wall time `hms` of `date`. */
    at: (date: ISODate, hms: string): void => { clock.at = etInstant(date, hms); http.now = now; http.today = today },
    /** Sets the price of one session of a ticker, or of several. */
    price: (ticker: string, dates: ISODate[], value: string): void => {
      const m = prices.get(ticker) ?? new Map<ISODate, string>()
      for (const d of dates) m.set(d, value)
      prices.set(ticker, m)
    },
    fail: (ticker: string, on: boolean): void => { if (on) failing.add(ticker); else failing.delete(ticker) },
    /** The requests made since the index `from`, in order. */
    since: (from: number): string[] => requests.slice(from),
    /** Seeds the closes: ten sessions of the three tickers without CLGA's 2027-09-29, CLHT's up to 2027-09-28. */
    seed: async (): Promise<void> => {
      const rows = MINE.flatMap((ticker) => SEEDED
        .filter((d) => !(ticker === GA && d === '2027-09-29') && !(ticker === HT && d > '2027-09-28'))
        .map((tradeDate) => ({ ticker, tradeDate, close: usd(BASE[ticker]!) })))
      await repos.priceHistoryRepo.upsertMany(rows)
    },
    /** The stored closes of a ticker as `[date, close]` pairs ("10.50"), oldest first. */
    stored: async (ticker: string, from?: ISODate): Promise<[string, string][]> =>
      (await repos.priceHistoryRepo.listForTicker(ticker, from)).map((r) => [r.tradeDate, `${r.close / 10_000n}.${String((r.close % 10_000n) / 100n).padStart(2, '0')}`]),
    /** Collects the `[closes] changed` lines the repositories log until `release`. */
    capture: (): void => {
      console.log = (...args: unknown[]): void => {
        if (typeof args[0] === 'string' && args[0].startsWith('[closes] changed')) changed.push(args[0])
        realLog(...args)
      }
    },
    release: (): void => { console.log = realLog },
  }
}
export type ClosesKit = ReturnType<typeof makeClosesKit>
