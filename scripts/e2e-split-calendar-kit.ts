/**
 * Shared plumbing of the split calendar e2e steps (e2e-split-calendar.ts for the candles, e2e-split-calendar-ib.ts for Infinite Buying): a fake
 * of Nasdaq.com's split list behind the real reader (`fetchSplitCalendar`, so its request, its parser and its rules for a complete answer are
 * driven), and the job's dependencies over the real repositories and settings.
 */
import { type ISODate } from '../packages/calendar/src/index'
import { fetchSplitCalendar } from '../packages/market-data/src/split-calendar'
import { t, type MsgKey } from '../packages/telegram/src/i18n'
import { ratioLabel } from '../packages/telegram/src/splits'
import type { getRepos } from '../apps/server/src/db/repos'
import { ownerBarTickers } from '../apps/server/src/domain/bar-tickers'
import type { SplitCalendarDeps, SplitCalendarResult } from '../apps/server/src/pipeline/split-calendar'
import { runSplitCalendar } from '../apps/server/src/pipeline/split-calendar'
import type { PriceBarsCounts } from '../apps/server/src/pipeline/price-bars'
import { tradingDay, type StatusRow, type Story } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'

/** A row of the fake list: `ratio` as the list writes it (`5 : 4`). */
export interface ListRow { symbol: string; effectiveOn: ISODate; ratio: string }

/** The fake list: the rows it answers (those dated on or after the asked day), what it was asked, and how it fails. */
export interface FakeList {
  rows: ListRow[]
  /** every `date=` the job asked for, in order */
  asked: ISODate[]
  /** `html`: a 200 that is not the list's JSON, as a blocked request answers */
  fail: 'html' | null
  fetch: typeof fetch
}

const mdy = (d: ISODate): string => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}/${d.slice(0, 4)}`

export function makeList(): FakeList {
  const list: FakeList = {
    rows: [], asked: [], fail: null,
    fetch: (async (input: unknown) => {
      const url = new URL(String(input))
      if (url.origin + url.pathname !== 'https://api.nasdaq.com/api/calendar/splits') throw new Error(`E2E FAILED: the split list was asked for ${url}`)
      const from = url.searchParams.get('date') as ISODate
      list.asked.push(from)
      if (list.fail === 'html') return new Response('<html><body>Access denied</body></html>', { status: 200, headers: { 'content-type': 'text/html' } })
      const rows = list.rows.filter((r) => r.effectiveOn >= from).map((r) => ({ symbol: r.symbol, name: `${r.symbol} Inc`, ratio: r.ratio, executionDate: mdy(r.effectiveOn) }))
      return new Response(JSON.stringify({ data: { rows }, status: { rCode: 200 } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch,
  }
  return list
}

/** The job's dependencies: the real reader over the fake list, the real repository and settings, the owner's list of candle tickers. */
export function calendarDeps(repos: ReturnType<typeof getRepos>, list: FakeList): SplitCalendarDeps {
  return {
    fetch: (from) => fetchSplitCalendar(from, list.fetch),
    repo: repos.splitCalendarRepo,
    settings: repos.settingsRepo,
    ownerTickers: () => ownerBarTickers(repos.settingsRepo),
  }
}

/** The advance notice of an entry: `runs` is the sentence about the runs on the ticker (`runsText`). */
export const advance = (ticker: string, numerator: number, denominator: number, date: ISODate, runs: string): string =>
  t('calendar-split', 'en', { ticker, numerator, denominator, date, runs }).trim()

/** The sentences of the runs of an advance notice on a ticker whose runs the entry will pause on its day. */
export const runsPaused = (list: string, date: ISODate): string => `${runsOn(list)} ${t('calendar-paused', 'en', { date, list })}`
export const noRun = (): string => t('split-recorded-none', 'en')
export const runsOn = (list: string): string => t('calendar-runs', 'en', { list })
export const goneText = (ticker: string, date: ISODate): string => t('calendar-split-gone', 'en', { ticker, date })
export const pricesChanged = (ticker: string): string => t('decision-prices-changed', 'en', { ticker })
export const notSeen = (ticker: string, numerator: number, denominator: number, date: ISODate, restarted?: ISODate): string => {
  const params = { ticker, ratio: ratioLabel(numerator, denominator, '', 'en'), date }
  return restarted === undefined ? t('decision-not-seen', 'en', params) : t('decision-not-seen-restarted', 'en', { ...params, restarted })
}

/** An entry of `GET /api/split-calendar` by ticker and day. */
export const entryOf = (board: { entries: any[] }, ticker: string, effectiveOn: ISODate): any => board.entries.find((e) => e.ticker === ticker && e.effectiveOn === effectiveOn)

/** The day's candle message as the notice words it (`notifyPriceBars`): the lines of the kinds that apply, in its order. */
export function daily(p: { unexplained?: string[]; explained?: string[]; items?: string[]; released?: string[]; staleSince?: ISODate }): string {
  const line = (key: MsgKey, tickers: string[] | undefined): string[] => (tickers?.length ? [t(key, 'en', { tickers: tickers.join(', ') })] : [])
  return [
    ...line('bars-terms-changed', p.unexplained), ...line('bars-terms-explained', p.explained),
    ...(p.items?.length ? [t('bars-decisions', 'en', { items: p.items.map((x) => `${x} (calendar)`).join(', ') })] : []),
    ...line('bars-released', p.released),
    ...(p.staleSince ? [t('bars-calendar-stale', 'en', { date: p.staleSince })] : []),
  ].join('\n')
}

/** What the candle half's step modules share: the story, the fake list, the first day of the story and the reads of the routes. */
export interface Cal {
  s: Story
  list: FakeList
  runId: number
  /** The n-th trading day after the holds step's last day (n from 1). */
  dd(n: number): ISODate
  /** The calendar read at 04:15 and the first candle run at 04:33 of `day`: the read's result, the run's counts and every message either sent. */
  morning(day: ISODate): Promise<{ read: SplitCalendarResult; run: PriceBarsCounts; msgs: string[] }>
  /** A candle run at `hms` of `day`: its counts and the messages it sent. */
  run(day: ISODate, hms: string): Promise<{ run: PriceBarsCounts; msgs: string[] }>
  /** How many times the message went out since the story began. */
  told(text: string): number
  board(): Promise<any>
  row(ticker: string): Promise<StatusRow>
  decide(id: number, action: string): Promise<Response>
  entryId(ticker: string, day: ISODate): Promise<number>
  restart(ticker: string): Promise<Response>
}

export function makeCal(s: Story, list: FakeList, runId: number): Cal {
  const { c, k, repos } = s
  const cal: Cal = {
    s, list, runId,
    dd: (n) => tradingDay(73 + n),
    morning: async (day) => {
      const before = k.sends.length
      s.at(day, '04:15:00')
      const read = await runSplitCalendar(k.deps)
      s.at(day, '04:33:20')
      const run = await s.run()
      return { read, run, msgs: k.sends.slice(before) }
    },
    run: async (day, hms) => {
      const before = k.sends.length
      s.at(day, hms)
      const run = await s.run()
      return { run, msgs: k.sends.slice(before) }
    },
    told: (text) => k.sends.filter((m) => m === text).length,
    board: async () => jsonOf(await c.req('GET', '/split-calendar', undefined, c.token)),
    row: async (ticker) => (await s.status()).find((r) => r.ticker === ticker)!,
    decide: async (id, action) => c.req('POST', `/split-calendar/${id}/decision`, { action }, c.token),
    entryId: async (ticker, day) => (await repos.splitCalendarRepo.listForTicker(ticker)).find((e) => e.effectiveOn === day)!.id,
    restart: async (ticker) => c.req('POST', `/price-bars/${ticker}/restart`, undefined, c.token),
  }
  return cal
}
