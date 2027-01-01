/**
 * Shared plumbing of the Infinite Buying e2e step (e2e-ib.ts, e2e-ib-end.ts, e2e-ib-splits.ts): the script's own clock, a fake price provider
 * (the closes as traded, the pre-market prices and the splits it reports), a ledger of every fill and correction the step books, and the
 * expected numbers computed from that ledger with the engine's exported functions.
 * The clock is New York time in December (EST, UTC-5); the days are the trading days from Monday 2026-12-07.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { ceilDiv, floorCents, formatUsd, parseUsd, roundDiv } from '../packages/core/src/money'
import type { OHLCBar, SplitEvent } from '../packages/market-data/src/yahoo'
import { formatT, ibBooks, starPrice, type IbCorrection, type IbCycleParams, type IbFill, type IbOrderKind } from '../packages/strategies/src/infinite-buying'
import { evalCents } from '../packages/strategies/src/value-rebalancing'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import { makeSplitRecorder } from '../apps/server/src/market/splits'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { runEveningCloses } from '../apps/server/src/pipeline/evening-closes'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { nyInstant } from '../apps/server/src/sim/ib-sim-prices'
import { cycleStartsOf } from '../apps/server/src/wire/split-cycles'
import { makeSplitNotice } from '../apps/server/src/wire/split-notice'
import { inOrder, makeIbAfterSplit } from '../apps/server/src/wire/ib-after-split'
import { runSplitCalendar } from '../apps/server/src/pipeline/split-calendar'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { ibRunLog } from './ib-run-log'

export const NAME = 'E2E IB'
export const TICKER = 'IBTQ'
export const POOL_CENTS = 200_000
export const SPLITS = 20
export const VOLATILITY_PPM = 150_000
/** One split's buy amount in myriadths: $2000.00 / 20 = $100.00. */
export const UNIT = 1_000_000n

const days: ISODate[] = ['2026-12-07']
while (days.length < 16) days.push(nextTradingDay(days.at(-1)!))
export const D = (n: number): ISODate => days[n - 1]!

export const usd = parseUsd
export const px = (p: bigint): string => '$' + formatUsd(p)
export const cycle1: IbCycleParams = { startDate: D(1), poolCents: POOL_CENTS, surplusCents: 0, splits: SPLITS, volatilityPpm: VOLATILITY_PPM, costPpm: 0 }
export const joined = (texts: readonly string[]): string => texts.join('\n')
export const head = (date: string, cycle: number): string => t('ib-orders-head', 'en', { name: NAME, ticker: TICKER, date, cycle })

/** An order line as the Telegram text writes it, built from the catalog. */
export function row(side: 'buy' | 'sell', type: 'loc' | 'moc' | 'limit', kind: IbOrderKind, shares: bigint | number, price: bigint | null): string {
  const params = { side: t(`ib-side-${side}`, 'en'), shares: Number(shares), type: t(`ib-type-${type}`, 'en'), kind: t(`ib-kind-${kind}`, 'en'), remarks: '' }
  return price === null ? t('ib-order-line-market', 'en', params) : t('ib-order-line', 'en', { ...params, price: px(price) })
}

/** The books of a cycle from its fills and corrections, at the morning of `day` (every fill without one), with T as text and the star price. */
export function booksOn(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[], day?: ISODate) {
  const b = ibBooks(cycle, fills, corrections, day)
  return { b, t: b.t, text: formatT(b.t), star: b.shares > 0 ? starPrice(b.avg, b.t, cycle.splits, cycle.volatilityPpm) : 0n }
}

/**
 * The order lines of a normal-mode day on the books given (20 splits): main row, average row (first half only), quarter sell and take-profit.
 * The buy amount is cash / (N - T) in myriadths (all the cash when N - T is 1 or less), as the engine's budget; day 1 (T 0) is the pool / N `UNIT`.
 */
export function linesOn({ b, t: tt, star }: ReturnType<typeof booksOn>, firstHalf: boolean): string[] {
  const main = star - 100n
  const left = BigInt(SPLITS) * tt.den - tt.num
  const [bn, bd] = left <= tt.den ? [BigInt(b.cashCents) * 100n, 1n] : [BigInt(b.cashCents) * 100n * tt.den, left]
  const n1 = bn / (bd * (firstHalf ? 2n : 1n) * main)
  const held = BigInt(b.shares)
  const q = held / 4n
  const out = [row('buy', 'loc', 'main', n1, main)]
  if (firstHalf) out.push(row('buy', 'loc', 'average', bn / (bd * floorCents(b.avg)) - n1, floorCents(b.avg)))
  if (q >= 1n) out.push(row('sell', 'loc', 'quarter', q, star))
  out.push(row('sell', 'limit', 'take-profit', held - q, ceilDiv(b.avg * 1_150_000n, 100_000_000n) * 100n))
  return out
}

/** What a kit is about when it is not the story of IBTQ: its ticker and name, and the fake provider's tables (closes and highs by day, pre-market prices). */
export interface IbKitOptions {
  ticker?: string; name?: string; closes?: Record<string, string>; highs?: Record<string, string>; pre?: Record<string, string>
  /** The splits the provider knows, by the day the new share count holds from; none by default for a kit with tables of its own. */
  splits?: Record<string, { numerator: number; denominator: number }>
  /** Wire what main.ts wires after a recorded split: the owner is told, then a run skipped for a split the calendar listed gets its orders. */
  afterSplit?: boolean
}

export function makeIbKit(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], options: IbKitOptions = {}) {
  const { repos } = http
  const ticker = options.ticker ?? TICKER
  const name = options.name ?? NAME
  // The fake provider. CLOSE is every close as it traded, HIGH the high of the days that have one (a close with no high answers none) and PRE
  // the pre-market price of a morning (a morning without one falls back to the last close). STOCK_SPLITS are the splits the provider knows, by
  // the day the new share count holds from: from that morning on it reports the split and answers every earlier close and high divided by the
  // ratio, as a provider's adjusted history does.
  const CLOSE: Record<string, string> = options.closes ?? {
    [prevTradingDay(D(1))]: '10.00', [D(1)]: '10.00', [D(2)]: '9.90', [D(3)]: '9.50', [D(4)]: '8.40', [D(5)]: '9.60',
    [D(6)]: '9.10', [D(7)]: '9.00', [D(8)]: '4.50', [D(9)]: '5.00', [D(10)]: '5.40', [D(11)]: '3.60', [D(12)]: '3.70', [D(13)]: '1.85',
  }
  const HIGH: Record<string, string> = options.highs ?? {}
  // Day 6 has none on purpose: the story shows a day with no price of today.
  const PRE: Record<string, string> = options.pre ?? {
    [D(1)]: '10.20', [D(2)]: '9.95', [D(3)]: '9.60', [D(4)]: '9.00', [D(5)]: '9.40', [D(7)]: '9.05', [D(8)]: '4.50', [D(9)]: '4.55', [D(10)]: '5.10', [D(11)]: '5.40', [D(12)]: '3.60', [D(13)]: '3.70', [D(14)]: '1.90',
  }
  const STOCK_SPLITS: Record<string, { numerator: number; denominator: number }> = options.splits ?? (options.closes === undefined ? { [D(8)]: { numerator: 2, denominator: 1 } } : {})

  const reported = (day: ISODate): SplitEvent[] => Object.entries(STOCK_SPLITS).filter(([on]) => on <= day).map(([date, ratio]) => ({ date, ...ratio }))
  /** A price of `date` (from `table`, the closes by default) as the provider answers it on the morning of `day`. */
  const provided = (date: ISODate, day: ISODate, table: Record<string, string> = CLOSE): bigint =>
    reported(day).reduce((price, s) => (date < s.date ? roundDiv(price * BigInt(s.denominator), BigInt(s.numerator)) : price), usd(table[date]!))
  /** The provider's price of the morning of `date`, as of 04:30 New York; null for a morning without one. */
  const priceOfToday = (date: ISODate) => (PRE[date] === undefined ? null : { price: usd(PRE[date]!), at: nyInstant(date, '04:30'), session: 'pre' as const })
  const highOf = (date: ISODate, day: ISODate): bigint | undefined => (HIGH[date] === undefined ? undefined : provided(date, day, HIGH))
  const bar = (date: ISODate, close: bigint, day: ISODate): OHLCBar => ({ date, open: close, high: highOf(date, day) ?? close, low: close, close })
  // Every message of the job that went out with something attached (the buttons under an orders message).
  const extras: { text: string; extra: Record<string, unknown> }[] = []

  let failing = false
  const sendOf: DayDeps['send'] = async (chat, text, extra) => {
    if (failing) throw new Error('telegram-down')
    if (extra !== undefined) extras.push({ text, extra })
    await dayDeps.send(chat, text)
  }

  const deps = (day: ISODate): DayDeps => ({
    ...dayDeps,
    today: () => day,
    send: sendOf,
    fetchLastClose: async () => {
      const date = prevTradingDay(day)
      if (CLOSE[date] === undefined) throw new Error(`no close for ${date}`)
      return { date, close: provided(date, day), high: highOf(date, day), splits: reported(day) }
    },
    fetchPriceOfToday: async (_ticker, date) => priceOfToday(date),
    // As main.ts stores a close: the close and, when the answer carried one, the day's high.
    persistClose: (tk, tradeDate, close, high) => repos.priceHistoryRepo.upsertClose({ ticker: tk, tradeDate, close, high }),
    // The real recorder over the scratch database, wired as main.ts wires it: a recorded split is announced to the owner.
    recordSplits: makeSplitRecorder({
      fetchBars: async (_ticker, from, to) => ({ bars: Object.keys(CLOSE).filter((d) => from <= d && d <= to).sort().map((d) => bar(d, provided(d, day), day)), splits: reported(day) }),
      repos,
      today: () => day,
      cycleStarts: cycleStartsOf(repos),
      onRecorded: makeRecorded(day),
    }),
  })
  function makeRecorded(day: ISODate) {
    // the story's clock, as the announcement's judgement of a stale calendar reads `now` (the real one would age a story-stamped read of 2027)
    const notice = makeSplitNotice({ repos, allowedChatIds: dayDeps.allowedChatIds, send: dayDeps.send, lang: 'en', now: () => (http.now ?? (() => new Date()))() })
    if (!options.afterSplit) return notice
    const after = makeIbAfterSplit({
      repos, allowedChatIds: dayDeps.allowedChatIds, send: sendOf, lang: 'en', today: () => day, now: () => http.now!(),
      fetchPriceOfToday: async (_ticker, date) => priceOfToday(date),
    })
    return inOrder('[splits] what follows a recorded split failed:', [notice, after])
  }

  const realNow = http.now
  const realToday = http.today
  const realSend = http.send
  const httpSent: string[] = []
  const get = async (path: string) => jsonOf(await c.req('GET', path, undefined, c.token))
  const send = (method: string, path: string, body?: unknown) => Promise.resolve(c.req(method, path, body, c.token))
  // What the step booked: the fills and corrections of cycle 1, then those of cycle 2.
  const ledger = { fills: [] as IbFill[], corrections: [] as IbCorrection[], second: [] as IbFill[], secondCorrections: [] as IbCorrection[] }
  const state = { id: 0 }
  let fillSeq = 0

  /** The books of the first cycle at the morning of `day`, from the ledger; without a day, every fill counts. */
  const at = (day?: ISODate) => booksOn(cycle1, ledger.fills, ledger.corrections, day)

  /** The script's clock: New York wall time `hhmm` on `day` (EST, UTC-5, in December and January alike). */
  const clock = (day: ISODate, hhmm: string): void => {
    const [h, m] = hhmm.split(':').map(Number)
    const at = new Date(`${day}T00:00:00Z`)
    at.setUTCHours(h! + 5, m!)
    http.now = () => at
    http.today = () => day
  }
  // The evening job over the same fake provider: it is asked for the close of `day` itself. Every ticker but the kit's counts as stored, so
  // the runs of the other steps are left alone.
  const eveningDeps = (day: ISODate): DayDeps => ({
    ...deps(day),
    now: () => http.now!(),
    fetchLastClose: async () => {
      if (CLOSE[day] === undefined) throw new Error(`no close for ${day}`)
      return { date: day, close: provided(day, day), high: highOf(day, day), splits: reported(day) }
    },
    // The production wiring of this function (main.ts) is covered by e2e-dashboard.ts; this one only lets the evening job see the kit's own closes.
    latestStoredCloseDate: async (tk) => (tk === ticker ? ((await repos.priceHistoryRepo.listForTicker(tk)).at(-1)?.tradeDate ?? null) : '9999-12-31'),
  })

  return {
    c, state, httpSent, ledger, get, send, at, repos, extras,
    ticker, name, CLOSE, HIGH, PRE,
    /** The close of `day` as it traded. */
    close: (day: ISODate): bigint => usd(CLOSE[day]!),
    /** The script's clock, for a caller outside the HTTP app (the Telegram button's handler). */
    today: () => http.today(),
    now: () => http.now!(),
    /** Every stored close of the ticker, by date. */
    stored: async (): Promise<Map<string, bigint>> => new Map((await repos.priceHistoryRepo.listForTicker(ticker)).map((r) => [r.tradeDate, r.close])),
    install: () => { http.send = async (chat, text) => { if (failing) throw new Error('telegram-down'); httpSent.push(text); await realSend(chat, text) } },
    /** While on, the kit's job sends and the installed web send throw `telegram-down`: nothing reaches a chat and nothing is recorded as sent. */
    failSends: (on: boolean): void => { failing = on },
    restore: () => { failing = false; http.now = realNow; http.today = realToday; http.send = realSend },
    clock,
    job: (day: ISODate, last = false) => runIbMorning(deps(day), { kind: last ? 'retry' : 'early' }),
    /** The job's dependencies of `day`. */
    deps,
    /** The split calendar job at `hhmm` (04:15 by default) on `day`, with the clock set to it and the dependencies given (the fake list and the real repositories). */
    calendar: (day: ISODate, splitCalendar: NonNullable<DayDeps['splitCalendar']>, hhmm = '04:15') => {
      clock(day, hhmm)
      return runSplitCalendar({ ...deps(day), now: () => http.now!(), splitCalendar })
    },
    /** What a price request does when the provider reports its splits as of `day`: they go to the recorder (the clock is the caller's). */
    recordReported: (day: ISODate) => deps(day).recordSplits!(ticker, reported(day)),
    /** The evening job (the clock set to 17:00 on `day`): stores the day's close and, when the provider has one, its high. */
    evening: (day: ISODate) => {
      clock(day, '17:00')
      return runEveningCloses(eveningDeps(day))
    },
    texts: () => sent.filter((s) => s.text.includes(ticker)).map((s) => s.text),
    detail: () => get(`/ib/runs/${state.id}`),
    log: (): Promise<any[]> => ibRunLog(get, state.id),
    book: async (side: 'buy' | 'sell', shares: number, price: string, filledOn: ISODate, into: IbFill[] = ledger.fills, accept?: { acceptCycleEnd: string }) => {
      const res = await send('POST', `/ib/runs/${state.id}/fills`, { side, shares, price, filledOn, ...accept })
      c.ok(res.status === 201, `POST /api/ib/runs/:id/fills ${side} ${shares} sh @ ${price} dated ${filledOn} -> 201`)
      into.push({ id: ++fillSeq, side, shares, price: usd(price), feeCents: 0, filledOn })
    },
    /**
     * Sends the request; when the answer is 409 `ib-cycle-ends` it sends it again with the 409's token. `asked` is the first answer (its status and
     * parsed body), `res` the answer of the accepted request; `between` runs after the first answer and before the second, to look at what the ask wrote.
     */
    acceptEnd: async (method: string, path: string, body: Record<string, unknown>, between?: (asked: { status: number; body: any }) => Promise<void>) => {
      const first = await send(method, path, body)
      const asked = { status: first.status, body: await jsonOf(first) }
      await between?.(asked)
      // Only a 409 cycle-end warning is answered with its token; any other first answer is returned as it is, sending nothing more.
      if (asked.status !== 409 || asked.body?.error !== 'ib-cycle-ends') return { asked, res: first }
      return { asked, res: await send(method, path, { ...body, acceptCycleEnd: asked.body.token }) }
    },
    /**
     * Settles `day` as nothing filled (`PUT /api/ib/runs/:id/assumed/:date` with no fills, the owner's "Edit and book" with nothing typed), so that
     * the orders sent that day are not assumed filled. The route settles a day after its close, so the script's clock is put at 17:10 of the day for the
     * call and back after it.
     */
    settle: async (day: ISODate) => {
      const [was, wasToday] = [http.now, http.today]
      clock(day, '17:10')
      try {
        const res = await send('PUT', `/ib/runs/${state.id}/assumed/${day}`, { fills: [] })
        c.ok(res.status === 201, `PUT /api/ib/runs/:id/assumed/${day} with no fills settles the day as nothing filled -> 201 (got ${res.status})`)
      } finally {
        http.now = was
        http.today = wasToday
      }
    },
    /** `linesOn` of the first cycle's books at the morning of `day`. */
    normalLines: (day: ISODate, firstHalf: boolean): string[] => linesOn(at(day), firstHalf),
    /** GET /api/dashboard: the third group lists the run with value = shares x the newest stored close + cash + surplus. */
    dash: async (label: string, want: { shares: number; cashCents: number; close: bigint; closeDate: ISODate }) => {
      const d = await get('/dashboard')
      c.ok(JSON.stringify(d.groups.map((g: any) => g.strategy)) === JSON.stringify(['mean-reversion', 'value-rebalancing', 'infinite-buying']), `dashboard ${label}: three groups, infinite buying last`)
      const g = d.groups[2]
      const r = g.runs.find((x: any) => x.id === state.id)
      const stockCents = evalCents(want.shares, want.close)
      c.ok(g.runs.length === 1 && r?.status === 'active' && r.shares === want.shares && r.cashCents === want.cashCents && r.close === want.close.toString() && r.closeDate === want.closeDate
        && r.closeMark === null && r.stockCents === stockCents && r.valueCents === stockCents + want.cashCents && g.totalCents === stockCents + want.cashCents && g.incomplete === false,
      `dashboard ${label}: the IB group lists the run with ${want.shares} sh x ${px(want.close)} = ${stockCents}c + cash and surplus ${want.cashCents}c = ${stockCents + want.cashCents}c: ${JSON.stringify(r)}`)
    },
  }
}
export type IbKit = ReturnType<typeof makeIbKit>
