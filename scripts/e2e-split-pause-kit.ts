/**
 * Shared plumbing of the split pause stories (e2e-split-pause.ts, e2e-split-pause-late.ts, e2e-split-pause-jump.ts,
 * e2e-split-pause-removed.ts): the real jobs, split recorder, Telegram button handler and HTTP app on a clock and a fake provider of the story's own, with the run lists narrowed to its ticker.
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { splitOrderText, type OrderView } from '../packages/telegram/src/split-pause'
import type { HttpDeps } from '../apps/server/src/http/app'
import { makeSplitRecorder } from '../apps/server/src/market/splits'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { cycleStartsOf } from '../apps/server/src/wire/split-cycles'
import { makeSplitHoldActions } from '../apps/server/src/wire/split-hold-actions'
import { afterRecord, splitHooksOf } from '../apps/server/src/wire/split-hooks'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { etInstant, only, type Pool } from './e2e-price-bars-kit'
import type { Repos } from './e2e-split-holds'

export interface Sent { text: string; buttons: string[] }
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
export const lines = (...list: string[]): string => list.join('\n')
/** An order as a cancel list names it. */
export const orderText = (side: OrderView['side'], type: OrderView['type'], shares: number, price: bigint | string | null): string =>
  splitOrderText({ side, type, shares, price: price === null ? null : BigInt(price) }, 'en')
/** The first line of the pause message of a recorded, expected or pending 2-for-1 split. */
export const splitHead = (ticker: string, day: ISODate, id: number, name: string): string =>
  t('split-pause-head', 'en', { ticker, ratio: t('split-pause-ratio', 'en', { num: 2, den: 1 }), day, id, name })

const MR_KIND = { buy_loc: ['buy', 'loc'], sell_loc: ['sell', 'loc'], market_sell: ['sell', 'market'], stop_sell: ['sell', 'stop'] } as const

export type Split = { date: ISODate; numerator: number; denominator: number }

/** The books of the runs as stored: nothing a pause, a pass or a removal writes. */
const BOOKS = [
  'mr_runs', 'mr_fills', 'mr_ledger', 'vr_runs', 'vr_cycles', 'vr_fills', 'vr_cash_moves', 'ib_runs', 'ib_cycles', 'ib_fills', 'ib_corrections',
  'ib_settled_days', 'run_split_answers',
]

export function splitStory(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool, ticker: string, start: ISODate) {
  const clock = { day: start, hms: '04:00:00' }
  const now = () => etInstant(clock.day, clock.hms)
  const today = () => clock.day
  /**
   * What the provider answers: the close of the trading day before, the price of today (null: none yet), and the split it lists; while
   * `refreshFails` the recorder's request for the new terms fails.
   */
  const provider = { close: '40.00', price: '40.10' as string | null, listed: null as Split | null, refreshFails: false }
  const sends: Sent[] = []
  const replies: string[] = []
  const send = async (_chat: string, text: string, extra?: Record<string, unknown>) => {
    const keyboard = (extra as { reply_markup?: { inline_keyboard: { callback_data: string }[][] } } | undefined)?.reply_markup
    sends.push({ text, buttons: (keyboard?.inline_keyboard ?? []).flat().map((b) => b.callback_data) })
  }
  const deps: DayDeps = {
    ...dayDeps,
    repos: {
      ...dayDeps.repos,
      runRepo: only(dayDeps.repos.runRepo, (r) => r.ticker === ticker),
      vrRunRepo: only(dayDeps.repos.vrRunRepo, (r) => r.ticker === ticker),
      ibRunRepo: only(dayDeps.repos.ibRunRepo, (r) => r.ticker === ticker),
    },
    today,
    now,
    send,
    fetchLastClose: async () => ({ date: prevTradingDay(clock.day), close: parseUsd(provider.close) }),
    persistClose: async (t, tradeDate, close) => { await repos.priceHistoryRepo.upsertMany([{ ticker: t, tradeDate, close }]) },
    fetchPriceOfToday: async () => (provider.price === null ? null : { price: parseUsd(provider.price), at: Math.floor(now().getTime() / 1000) - 60, session: 'pre' }),
  }
  deps.recordSplits = makeSplitRecorder({
    // the provider's answer once it knows the split: every stored day in the new terms, and the split
    fetchBars: async (t) => {
      const split = provider.listed!
      if (provider.refreshFails) throw new Error('refresh down')
      const adjusted = (price: bigint) => (price * BigInt(split.denominator)) / BigInt(split.numerator)
      const bars = (await repos.priceHistoryRepo.listForTicker(t)).map((r) => {
        const p = adjusted(r.close)
        return { date: r.tradeDate as ISODate, open: p, high: p, low: p, close: p }
      })
      return { bars, splits: [split] }
    },
    repos, today, now, cycleStarts: cycleStartsOf(repos), onRecorded: afterRecord(() => deps),
  })
  const splitHooks = splitHooksOf(deps)
  const actions = makeSplitHoldActions({ repos, allowedChatIds: ['chat-1'], send: async (_chat, text) => { replies.push(text) }, lang: 'en', today, now, splitHooks })

  const post = (path: string, body: unknown) => c.req('POST', path, body, c.token)
  const get = async (path: string) => jsonOf(await c.req('GET', path, undefined, c.token))
  async function created(path: string, body: Record<string, unknown>): Promise<number> {
    const res = await post(path, body)
    c.ok(res.status === 201, `POST /api${path} ${ticker} -> 201`)
    return ((await jsonOf(res)) as { id: number }).id
  }

  return {
    deps, provider, sends, replies, actions, post, get,
    at(day: ISODate, hms: string) { clock.day = day; clock.hms = hms },
    /** The messages about the ticker since `from`. */
    about: (from: number) => sends.slice(from).filter((s) => s.text.includes(ticker)),
    created,
    /** An Infinite Buying run of $10,000.00 over 20 turns, with no fill. */
    ib: (name: string) => created('/ib/runs', { name, ticker, poolCents: 1_000_000, splits: 20, compounding: false, costPpm: 0 }),
    /** A mean reversion run with two held buckets of 25 shares bought at 40.00 on `first` and `second`. */
    mr: (name: string, first: ISODate, second: ISODate) => created('/mr/runs', {
      name, ticker, poolCents: 1_000_000, costPpm: 1_000,
      seed: { cashCents: 400_000, buckets: [{ shares: 25, buyPrice: '40.00', filledOn: first }, { shares: 25, buyPrice: '40.00', filledOn: second }] },
    }),
    /** The shares of the held buckets of an MR run. */
    async mrShares(id: number): Promise<number[]> {
      const state = JSON.parse((await repos.runRepo.get(id))!.stateJson) as { buckets: { shares: number }[] }
      return state.buckets.map((b) => b.shares).filter((n) => n > 0)
    },
    /** The MR orders of `day` that are open, as a cancel list names them. */
    async mrOut(id: number, day: ISODate): Promise<string[]> {
      return (await repos.orderRepo.listForRun(id, day)).filter((o) => o.status === 'open')
        .map((o) => orderText(MR_KIND[o.kind][0], MR_KIND[o.kind][1], o.shares, o.kind === 'market_sell' ? null : o.limitPrice))
    },
    /** The rungs of the VR run's ladder, as a cancel list names them. */
    async vrOut(id: number): Promise<string[]> {
      const ladder = (await get(`/vr/runs/${id}`)).ladder as Record<'buy' | 'sell', { shares: number; price: string }[]>
      return (['buy', 'sell'] as const).flatMap((side) => ladder[side].map((r) => orderText(side, 'limit', r.shares, r.price)))
    },
    /** "status cause" of each run, by its page's path. */
    statuses: (paths: string[]) => Promise.all(paths.map(async (path) => { const body = await get(path); const run = body.run ?? body; return `${run.status} ${run.pauseCause}` })),
    /** The stored books of the runs, but for the tables in `except`. */
    async books(ids: number[], except: string[] = []): Promise<string> {
      const out: unknown[] = []
      for (const table of BOOKS.filter((b) => !except.includes(b))) {
        const [rows] = (await pool.query(`SELECT * FROM ${table} WHERE run_id IN (?)`, [ids])) as [unknown[], unknown]
        out.push([table, rows.map((r) => JSON.stringify(r)).sort()])
      }
      return JSON.stringify(out)
    },
    /** Runs `story` with the HTTP app on the story's clock, hooks and chat, and puts the app back. */
    async run(story: () => Promise<void>): Promise<void> {
      const was = { today: http.today, now: http.now, hooks: http.splitHooks, send: http.send }
      try {
        Object.assign(http, { today, now, splitHooks, send })
        await story()
      } finally {
        Object.assign(http, { today: was.today, now: was.now, splitHooks: was.hooks, send: was.send })
      }
    },
  }
}
export type SplitStory = ReturnType<typeof splitStory>
