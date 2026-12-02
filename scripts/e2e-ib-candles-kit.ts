/**
 * Plumbing of the Infinite Buying candles step (e2e-ib-candles*.ts): a run of its own on ticker IBCN over twelve trading days, the IB kit's fake
 * provider for the closes and pre-market prices, and the candle job over the candle story's fake chart endpoint (e2e-price-bars-kit.ts), run
 * for real: `runPriceBars` with the real collector, repositories and notifier, so that the steps after a collector run (the told line, the
 * orders sent again) run as the job calls them and their messages are recorded like every other message of the story.
 *
 * The story has two direct writes, both here: the database stamps `ib_day_logs.created_at` with its own clock, which the judgement of a day
 * reads as the moment orders were sent, so every log row is stamped with the story's clock right after it is inserted (`install`); and the
 * rows of IBCN in `price_bars` and `price_bar_tickers` are deleted when the story ends (`cleanup`), so that the candle story's empty status route holds.
 * Every candle is stored by the collector. A candle's price is the story's own (`candle`): 9.00 with a high of 9.10 unless the step sets another.
 * The days are New York time in February and March (EST, UTC-5): the run lives on twelve trading days from the one after the split calendar's.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { ceilDiv, formatUsd, parseUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import { runPriceBars } from '../apps/server/src/pipeline/price-bars'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { makePriceBarsDeps } from '../apps/server/src/wire/price-bars'
import type { E2eCtx } from './e2e-ctx'
import { P } from './e2e-ib-capture-kit'
import { makeIbKit } from './e2e-ib-kit'
import { iso, makeProvider, only, slotAt, type Pool, type Repos } from './e2e-price-bars-kit'

export const CN = 'IBCN'
export const CN_NAME = 'E2E IB candles'

// The split calendar's Infinite Buying half lives on the six trading days after the screenshot story's last (P(14)).
const calendarDays: ISODate[] = [nextTradingDay(P(14))]
while (calendarDays.length < 6) calendarDays.push(nextTradingDay(calendarDays.at(-1)!))
const days: ISODate[] = [nextTradingDay(calendarDays.at(-1)!)]
while (days.length < 12) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 12). */
export const S = (n: number): ISODate => days[n - 1]!

export const usd = parseUsd
export const px = (p: bigint): string => '$' + formatUsd(p)
export const sessionWord = (s: 'pre' | 'regular' | 'post'): string => t(`ib-session-${s}`, 'en')
/** A price in myriadths as the fake chart endpoint wants it: cents. */
export const centsOf = (p: bigint): number => Number(p / 100n)
const text = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))
export const same = (a: unknown, b: unknown): boolean => text(a) === text(b)

/** The line the owner is told once when the candles show a take-profit reached (`ib-take-profit-assumed`). */
export const toldLine = (price: bigint, shares: number, time: string, session: 'pre' | 'regular' | 'post'): string =>
  t('ib-take-profit-assumed', 'en', { name: CN_NAME, ticker: CN, price: px(price), shares, time, session: sessionWord(session) })
/** The line when the day is settled already (`ib-take-profit-settled`: it names no share count). */
export const settledLine = (price: bigint, time: string, session: 'pre' | 'regular' | 'post', date: ISODate): string =>
  t('ib-take-profit-settled', 'en', { name: CN_NAME, ticker: CN, price: px(price), time, session: sessionWord(session), date })
/** True when an action (see `mark`) sent nothing: no web message, no job or collector message, no log row. */
export const nothing = (s: { web: string[]; msgs: string[]; rows: number }): boolean => s.web.length === 0 && s.msgs.length === 0 && s.rows === 0

/** A take-profit order of the wire form: price in myriadths as text. */
export interface TpOrder { side: 'sell'; type: 'limit'; kind: 'take-profit'; price: string; shares: number; remarks: string[] }

/** The take-profit order of a run page's plan, checked against the plan's own books: 15 % over the average, rounded up to the cent, for what is left after the quarter. */
export function tpOf(detail: any): { order: TpOrder; price: bigint; shares: number } {
  const order = detail.plan.orders.find((o: TpOrder) => o.kind === 'take-profit')
  const avg = BigInt(detail.plan.avg)
  const price = ceilDiv(avg * 1_150_000n, 100_000_000n) * 100n
  if (order === undefined || order.type !== 'limit' || BigInt(order.price) !== price || order.shares !== detail.plan.shares - Math.floor(detail.plan.shares / 4)) {
    throw new Error(`E2E FAILED: the plan's take-profit is not 15 % over the average for the shares after the quarter: ${JSON.stringify(order)} on ${detail.plan.shares} sh at ${detail.plan.avg}`)
  }
  return { order, price: BigInt(order.price), shares: order.shares }
}

/** What a step reads of the clock: the time of a candle's start as an ISO instant. */
export const startOf = (date: ISODate, hhmm: string): string => iso(slotAt(date, hhmm))

/** The assumed day `date` of a run page, as the plan lists it. */
export const dayOf = (detail: any, date: string): any => detail.plan.assumedDays.find((d: any) => d.date === date)
/** The take-profit row of an assumed day. */
export const tpRow = (day: any): any => day.rows.find((r: any) => r.kind === 'take-profit')
/** The shares the filled rows of an assumed day add to the books: buys minus sells. */
export const netShares = (day: any): number => day.rows.filter((r: any) => r.outcome === 'filled').reduce((n: number, r: any) => n + (r.side === 'buy' ? r.shares : -r.shares), 0)
/** What a sale of `shares` at `price` (myriadths) adds to the cash, in cents (the fee rate of the run is 0). */
export const proceeds = (price: bigint, shares: number): number => Number((price * BigInt(shares)) / 100n)

export async function makeCandlesKit(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], repos: Repos, pool: Pool) {
  // Every close is 9.00, so that the buy rows of a day (all above it) fill at the close and no sell does; the 04:30 request answers 9.10 on every
  // morning of the story but the last two, whose steps say what the reference price is then. No daily high is stored but where a step sets one.
  const CLOSE: Record<string, string> = {}
  const PRE: Record<string, string> = {}
  for (let d = prevTradingDay(S(1)), n = 0; n <= 13; d = nextTradingDay(d), n++) CLOSE[d] = '9.00'
  for (let n = 1; n <= 10; n++) PRE[S(n)] = '9.10'
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: CN, name: CN_NAME, closes: CLOSE, highs: {}, pre: PRE, splits: {} })

  const provider = makeProvider(() => http.now!())
  const shapes = new Map<string, { close: number; high: number }>()
  provider.shapes.set(CN, (date, startAt) => shapes.get(`${date}@${startAt}`) ?? { close: 900, high: 910 })
  const runRepos = {
    ...dayDeps.repos,
    runRepo: only(dayDeps.repos.runRepo, () => false), vrRunRepo: only(dayDeps.repos.vrRunRepo, () => false),
    ibRunRepo: only(dayDeps.repos.ibRunRepo, (r) => r.id === k.state.id),
  }

  // The database stamps a log row with its own clock; the judgement reads that as the moment the orders were sent (see the header).
  const log = repos.ibDayLogRepo
  const insert = log.insert
  const stamped: typeof insert = async (row) => {
    const id = await insert.call(log, row)
    await pool.query('UPDATE ib_day_logs SET created_at = FROM_UNIXTIME(?) WHERE id = ?', [Math.floor(http.now!().getTime() / 1000), id])
    return id
  }

  return {
    ...k,
    provider,
    install: () => { k.install(); log.insert = stamped },
    restore: () => { log.insert = insert; k.restore() },
    /** Sets the candle that starts at New York time `hhmm` of `date`: its high, and its close (9.00 by default). */
    candle: (date: ISODate, hhmm: string, high: bigint, close = 900) => { shapes.set(`${date}@${slotAt(date, hhmm)}`, { close, high: Math.max(close, centsOf(high)) }) },
    /** One run of the candle job at `hhmm` on `date`: its counts and every message sent during it. */
    collect: async (date: ISODate, hhmm: string) => {
      k.clock(date, hhmm)
      const before = sent.length
      const today = () => http.today()
      const now = () => http.now!()
      const deps: DayDeps = {
        ...k.deps(date), repos: runRepos, now, today,
        priceBars: makePriceBarsDeps({ repos, recordSplits: k.deps(date).recordSplits!, today, now, fetchImpl: provider.fetch }),
      }
      const counts = await runPriceBars(deps)
      if (typeof counts === 'string') throw new Error(`E2E FAILED: the candle run answered '${counts}'`)
      if (provider.violations.length > 0) throw new Error(`E2E FAILED: the collector asked the provider wrongly: ${provider.violations.join('; ')}`)
      return { counts, msgs: sent.slice(before).map((s) => s.text) }
    },
    /** One pass of the 04:30 job family: its counts and every message sent during it. */
    pass: async (date: ISODate, hhmm: string, last = false) => {
      k.clock(date, hhmm)
      const before = sent.length
      const counts: any = await k.job(date, last)
      return { counts, msgs: sent.slice(before).map((s) => s.text) }
    },
    /** The evening job at 17:00; the clock is left at 17:05. */
    closeDay: async (date: ISODate) => {
      const res: any = await k.evening(date)
      k.clock(date, '17:05')
      return res
    },
    /** What the web told the chat (a settle or a resend through the routes) since `from` (an index of `httpSent`). */
    web: (from: number): string[] => k.httpSent.slice(from),
    /**
     * A mark taken BEFORE an action: the returned function says what the action sent since (the web's messages of the routes, the job's and the
     * collector's messages, and the log rows written: a resend writes one). An action that must send nothing is checked with `nothing(await since())`.
     */
    mark: async () => {
      const web = k.httpSent.length
      const msgs = sent.length
      const rows = (await k.log()).length
      return async () => ({ web: k.httpSent.slice(web), msgs: sent.slice(msgs).map((s) => s.text), rows: (await k.log()).length - rows })
    },
    /** The ticker's rows in `price_bars` and `price_bar_tickers` are deleted, so that the candle story starts with none. */
    cleanup: async () => {
      await pool.query('DELETE FROM price_bars WHERE ticker = ?', [CN])
      await pool.query('DELETE FROM price_bar_tickers WHERE ticker = ?', [CN])
    },
    /** The fills of the run, oldest first (the route answers newest first). */
    fills: async (): Promise<any[]> => ((await k.get(`/ib/runs/${k.state.id}/fills`)) as any[]).reverse(),
    /** The sent rows of a day, ascending: `kind`, the take-profit order's price and the stamped moment. */
    sentRows: async (date: ISODate) => {
      const rows = (await k.log()).filter((e) => e.tradeDate === date && (e.kind === 'morning' || e.kind === 'resend')).reverse()
      return rows.map((e) => ({ kind: e.kind as string, tp: BigInt(e.orders.find((o: TpOrder) => o.kind === 'take-profit').price) }))
    },
    notified: (date: ISODate, kind: 'take-profit' | 'settle-waiting') => repos.ibDayNoticeRepo.has(k.state.id, date, kind),
  }
}
export type CandlesKit = Awaited<ReturnType<typeof makeCandlesKit>>

/** The day's morning: the 04:30 job sends the orders once, as the run page plans them (final, no early day, nothing counted of the day yet). */
export async function morningOf(k: CandlesKit, day: ISODate, label: string) {
  const job = await k.pass(day, '04:30')
  const d0 = await k.detail()
  const tp = tpOf(d0)
  k.c.ok(job.counts.sent === 1 && job.msgs.length === 1 && d0.sent === 'same' && d0.plan.provisional === false && d0.plan.early.length === 0 && d0.plan.blocked === null,
    `${label}: the 04:30 job sent the orders once, the plan is final, nothing is early: take-profit ${tp.shares} sh @ ${px(tp.price)}`)
  return { d0, tp, job }
}
