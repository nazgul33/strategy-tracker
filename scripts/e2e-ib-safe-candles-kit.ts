/**
 * Plumbing of the IBSC story (e2e-ib-safe-candles*.ts): one Infinite Buying run on ticker IBSC over Monday 2027-10-18 to Thursday 2027-10-21 (EDT,
 * UTC-4), the IB kit's fake closes and pre-market prices in the old terms all story, the candle job run for real over the candle story's fake chart
 * endpoint (`runPriceBars` with the real collector, repositories and notifier), the 04:30 job, the evening job, a cross-check of its own and
 * "The market is open" over the same jobs' dependencies.
 * Every dependency of a job is the story's: the run lists narrowed to IBSC (one repositories object all story, because the once-a-day messages are
 * keyed on it), the owner's list of candle tickers empty, the clock the story's (`at`: New York wall time, EDT, which the IB kit's own clock is not).
 * The story's direct writes: the rows of IBSC in `price_bars` and `price_bar_tickers` are deleted when it ends (`cleanup`), so that the next story
 * starts with none; and `console.log` is spied for the `[ib-candles] dropped` lines (`drops`) until `release`.
 */
import type { ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { runEveningCloses } from '../apps/server/src/pipeline/evening-closes'
import { crossCheckOncePerDay } from '../apps/server/src/pipeline/cross-check'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { runPriceBars } from '../apps/server/src/pipeline/price-bars'
import { openMarket } from '../apps/server/src/wire/ib-market-open'
import { makePriceBarsDeps } from '../apps/server/src/wire/price-bars'
import type { E2eCtx } from './e2e-ctx'
import { sessionWord } from './e2e-ib-candles-kit'
import { makeIbKit, px, usd } from './e2e-ib-kit'
import { etInstant, makeProvider, only, slotAt, type Pool, type Repos } from './e2e-price-bars-kit'

export const SC = 'IBSC'
export const SC_NAME = 'E2E IB safe candles'
export const FRI: ISODate = '2027-10-15'
export const MON: ISODate = '2027-10-18'
export const TUE: ISODate = '2027-10-19'
export const WED: ISODate = '2027-10-20'
export const THU: ISODate = '2027-10-21'

/** The line the owner is told once when the candles show a take-profit reached (`ib-take-profit-assumed`). */
export const toldLine = (price: bigint, shares: number, time: string, session: 'pre' | 'regular' | 'post'): string =>
  t('ib-take-profit-assumed', 'en', { name: SC_NAME, ticker: SC, price: px(price), shares, time, session: sessionWord(session) })
/** The line that takes a told take-profit back (`ib-take-profit-withdrawn-day`: a past day). */
export const withdrawnDayLine = (price: bigint, date: ISODate): string => t('ib-take-profit-withdrawn-day', 'en', { name: SC_NAME, ticker: SC, price: px(price), date })

export async function makeSafeKit(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], repos: Repos, pool: Pool) {
  // Every close is 9.00; Tuesday's stored high is 9.40, so that a 05:00 pre-market candle that reaches the take-profit (pre-market is not in the daily high)
  // is the only price that does. No other day stores a high.
  const CLOSE: Record<string, string> = { [FRI]: '9.00', [MON]: '9.00', [TUE]: '9.00', [WED]: '9.00' }
  const HIGH: Record<string, string> = { [TUE]: '9.40' }
  const PRE: Record<string, string> = { [MON]: '9.10', [TUE]: '9.10', [WED]: '9.10', [THU]: '9.10' }
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: SC, name: SC_NAME, closes: CLOSE, highs: HIGH, pre: PRE, splits: {} })

  const at = (date: ISODate, hhmm: string): void => {
    const instant = etInstant(date, `${hhmm}:00`)
    http.now = () => instant
    http.today = () => date
  }
  const now = (): Date => http.now!()
  const today = (): ISODate => http.today()

  const provider = makeProvider(now)
  const shapes = new Map<string, { close: number; high: number }>()
  provider.shapes.set(SC, (date, startAt) => shapes.get(`${date}@${startAt}`) ?? { close: 900, high: 910 })
  const runRepos = {
    ...dayDeps.repos,
    runRepo: only(dayDeps.repos.runRepo, () => false), vrRunRepo: only(dayDeps.repos.vrRunRepo, () => false),
    ibRunRepo: only(dayDeps.repos.ibRunRepo, (r) => r.ticker === SC),
  }

  const cross = { closed: false, asked: [] as ISODate[] }
  const closeRequests: string[] = []
  // wrapped once, as main.ts wraps the real one: an answer with a `remoteOpen` (the closed one) is kept for the day, the open one (no `remoteOpen`) is asked again
  const crossCheck = crossCheckOncePerDay(async (day) => { cross.asked.push(day); return cross.closed ? { agree: false, remoteOpen: false } : { agree: true } })
  /** The job dependencies of `date`: the story's repositories, clock and cross-check; every last-close request is recorded. */
  const jobDeps = (date: ISODate): DayDeps => {
    const base = k.deps(date)
    return {
      ...base, repos: runRepos, now,
      crossCheck,
      fetchLastClose: async (ticker) => { closeRequests.push(`${date} ${ticker}`); return base.fetchLastClose(ticker) },
    }
  }

  const realLog = console.log
  const drops: string[] = []
  console.log = (...args: unknown[]): void => {
    if (typeof args[0] === 'string' && args[0].startsWith('[ib-candles] dropped')) drops.push(args[0])
    realLog(...args)
  }

  return {
    ...k, provider, at, cross, closeRequests, drops,
    /** Sets the candle that starts at New York time `hhmm` of `date`: its high, and its close (9.00 by default). */
    candle: (date: ISODate, hhmm: string, high: bigint, close = 900) => { shapes.set(`${date}@${slotAt(date, hhmm)}`, { close, high: Math.max(close, Number(high / 100n)) }) },
    /** One pass of the 04:30 job family at `hhmm` on `date`: its answer and every message sent during it. */
    pass: async (date: ISODate, hhmm: string) => {
      at(date, hhmm)
      const before = sent.length
      const counts = await runIbMorning(jobDeps(date), { kind: 'early' })
      return { counts, msgs: sent.slice(before).map((s) => s.text) }
    },
    /** "The market is open" wired as main.ts wires it, over the job dependencies of `date` (the harness leaves it off); answers what takes it off again. */
    wireOpenMarket: (date: ISODate): (() => void) => {
      const was = http.openMarket
      http.openMarket = (id) => openMarket(jobDeps(date), id)
      return () => { http.openMarket = was }
    },
    /** One run of the candle job at `hhmm` on `date`: its counts and every message sent during it. */
    collect: async (date: ISODate, hhmm: string) => {
      at(date, hhmm)
      const before = sent.length
      // the job serves IBSC alone: the owner's list is empty and no simulation has used a ticker lately (the earlier stories' tickers are not this provider's)
      const wired = makePriceBarsDeps({ repos, recordSplits: k.deps(date).recordSplits!, today, now, fetchImpl: provider.fetch })
      const repo = Object.create(wired.repo, { tickers: { value: Object.create(wired.repo.tickers, { simTickers: { value: async () => [] as string[] } }) } })
      const priceBars = { ...wired, repo, ownerTickers: async () => [] as string[] }
      const counts = await runPriceBars({ ...jobDeps(date), priceBars })
      if (typeof counts === 'string') throw new Error(`E2E FAILED: the candle run answered '${counts}'`)
      if (provider.violations.length > 0) throw new Error(`E2E FAILED: the collector asked the provider wrongly: ${provider.violations.join('; ')}`)
      return { counts, msgs: sent.slice(before).map((s) => s.text) }
    },
    /** The evening job at 17:00 on `date` (EDT); the clock is left at 17:05. */
    evening: async (date: ISODate) => {
      at(date, '17:00')
      const high = HIGH[date]
      const res = await runEveningCloses({
        ...jobDeps(date),
        fetchLastClose: async (ticker) => { closeRequests.push(`${date} ${ticker}`); return { date, close: usd(CLOSE[date]!), high: high === undefined ? undefined : usd(high), splits: [] } },
        latestStoredCloseDate: (ticker) => repos.priceHistoryRepo.latestDate(ticker),
      })
      at(date, '17:05')
      return res
    },
    /** A mark taken BEFORE an action: what the action sent since (the web's messages, the jobs' messages) and the log rows it wrote. */
    mark: async () => {
      const web = k.httpSent.length
      const msgs = sent.length
      const rows = (await k.log()).length
      return async () => ({ web: k.httpSent.slice(web), msgs: sent.slice(msgs).map((s) => s.text), rows: (await k.log()).length - rows })
    },
    notified: (date: ISODate, kind: 'take-profit' | 'settle-waiting') => repos.ibDayNoticeRepo.has(k.state.id, date, kind),
    /** The highest stored close of IBSC's candles (cents), read from `price_bars` (the repository has no such read). */
    maxClose: async (): Promise<number> => {
      const [found] = (await pool.query('SELECT MAX(close) AS top FROM price_bars WHERE ticker = ?', [SC])) as [{ top: unknown }[], unknown]
      return Number(found[0]?.top ?? 0)
    },
    release: (): void => { console.log = realLog },
    /** The ticker's rows in `price_bars` and `price_bar_tickers` are deleted, so that the next story starts with none. */
    cleanup: async () => {
      await pool.query('DELETE FROM price_bars WHERE ticker = ?', [SC])
      await pool.query('DELETE FROM price_bar_tickers WHERE ticker = ?', [SC])
    },
  }
}
export type SafeKit = Awaited<ReturnType<typeof makeSafeKit>>
