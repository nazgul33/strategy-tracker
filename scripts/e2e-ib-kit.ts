/**
 * Shared plumbing of the Infinite Buying e2e step (e2e-ib.ts, e2e-ib-end.ts, e2e-ib-splits.ts): the script's own clock, a fake price provider
 * (the closes as traded, the pre-market prices and the splits it reports), a ledger of every fill and correction the step books, and the
 * expected numbers computed from that ledger with the engine's exported functions.
 * The clock is New York time in December (EST, UTC-5); the days are the trading days from Monday 2026-12-07.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { ceilDiv, floorCents, formatUsd, parseUsd, roundDiv } from '../packages/core/src/money'
import type { OHLCBar, SplitEvent } from '../packages/market-data/src/yahoo'
import { formatT, ibBooks, ibT, starPrice, type IbCorrection, type IbCycleParams, type IbFill } from '../packages/strategies/src/infinite-buying'
import { evalCents } from '../packages/strategies/src/value-rebalancing'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import { makeSplitRecorder } from '../apps/server/src/market/splits'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { makeSplitNotice } from '../apps/server/src/wire/split-notice'
import { jsonOf, type E2eCtx } from './e2e-ctx'

export const NAME = 'E2E IB'
export const TICKER = 'IBTQ'
export const POOL_CENTS = 200_000
export const SPLITS = 20
export const VOLATILITY_PPM = 150_000
/** One split's buy amount in myriadths: $2000.00 / 20 = $100.00. */
export const UNIT = 1_000_000n

const days: ISODate[] = ['2026-12-07']
while (days.length < 15) days.push(nextTradingDay(days.at(-1)!))
export const D = (n: number): ISODate => days[n - 1]!

export const usd = parseUsd
export const px = (p: bigint): string => '$' + formatUsd(p)
export const cycle1: IbCycleParams = { startDate: D(1), poolCents: POOL_CENTS, surplusCents: 0, splits: SPLITS, volatilityPpm: VOLATILITY_PPM }
export const joined = (texts: readonly string[]): string => texts.join('\n')
export const head = (date: string, cycle: number): string => t('ib-orders-head', 'en', { name: NAME, ticker: TICKER, date, cycle })

/** An order line as the Telegram text writes it, built from the catalog. */
export function row(side: 'buy' | 'sell', type: 'loc' | 'moc' | 'limit', kind: string, shares: bigint | number, price: bigint | null): string {
  const params = { side: t(`ib-side-${side}`, 'en'), shares: Number(shares), type: t(`ib-type-${type}`, 'en'), kind: t(`ib-kind-${kind}`, 'en'), remarks: '' }
  return price === null ? t('ib-order-line-market', 'en', params) : t('ib-order-line', 'en', { ...params, price: px(price) })
}

export function makeIbKit(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]) {
  const { repos } = http
  // The fake provider. CLOSE is every close as it traded and PRE the pre-market price of a morning (a morning without one falls back to the
  // last close). STOCK_SPLITS are the splits the provider knows, by the day the new share count holds from: from that morning on it reports
  // the split and answers every earlier close divided by the ratio, as a provider's adjusted history does.
  const CLOSE: Record<string, string> = {
    [prevTradingDay(D(1))]: '10.00', [D(1)]: '10.00', [D(2)]: '9.90', [D(3)]: '9.50', [D(4)]: '8.40', [D(5)]: '9.60',
    [D(6)]: '9.10', [D(7)]: '9.00', [D(8)]: '4.50', [D(9)]: '5.00', [D(10)]: '5.40', [D(11)]: '3.60', [D(12)]: '3.70', [D(13)]: '1.85',
  }
  const PRE: Record<string, string> = {
    [D(1)]: '10.20', [D(2)]: '9.95', [D(3)]: '9.60', [D(4)]: '9.00', [D(5)]: '9.40', [D(7)]: '9.05', [D(9)]: '4.55', [D(10)]: '5.10', [D(14)]: '1.90',
  }
  const STOCK_SPLITS: Record<string, { numerator: number; denominator: number }> = { [D(8)]: { numerator: 2, denominator: 1 } }

  const reported = (day: ISODate): SplitEvent[] => Object.entries(STOCK_SPLITS).filter(([on]) => on <= day).map(([date, ratio]) => ({ date, ...ratio }))
  /** The close of `date` as the provider answers it on the morning of `day`. */
  const provided = (date: ISODate, day: ISODate): bigint =>
    reported(day).reduce((close, s) => (date < s.date ? roundDiv(close * BigInt(s.denominator), BigInt(s.numerator)) : close), usd(CLOSE[date]!))
  const bar = (date: ISODate, close: bigint): OHLCBar => ({ date, open: close, high: close, low: close, close })
  // Every message of the job that went out with something attached (the buttons under an orders message).
  const extras: { text: string; extra: Record<string, unknown> }[] = []

  const deps = (day: ISODate): DayDeps => ({
    ...dayDeps,
    today: () => day,
    send: async (chat, text, extra) => {
      if (extra !== undefined) extras.push({ text, extra })
      await dayDeps.send(chat, text)
    },
    fetchLastClose: async () => {
      const date = prevTradingDay(day)
      if (CLOSE[date] === undefined) throw new Error(`no close for ${date}`)
      return { date, close: provided(date, day), splits: reported(day) }
    },
    fetchPreMarketPrice: async (_ticker, date) => (PRE[date] === undefined ? null : usd(PRE[date]!)),
    persistClose: async (ticker, tradeDate, close) => { await repos.priceHistoryRepo.upsertMany([{ ticker, tradeDate, close }]) },
    // The real recorder over the scratch database, wired as main.ts wires it: a recorded split is announced to the owner.
    recordSplits: makeSplitRecorder({
      fetchBars: async (_ticker, from, to) => ({ bars: Object.keys(CLOSE).filter((d) => from <= d && d <= to).sort().map((d) => bar(d, provided(d, day))), splits: reported(day) }),
      repos,
      today: () => day,
      onRecorded: makeSplitNotice({ repos, allowedChatIds: dayDeps.allowedChatIds, send: dayDeps.send, lang: 'en' }),
    }),
  })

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
  const at = (day?: ISODate) => {
    const b = ibBooks(cycle1, ledger.fills, ledger.corrections, day)
    const tt = ibT(b.shares, b.avg, POOL_CENTS, SPLITS)
    return { b, t: tt, text: formatT(tt), star: b.shares > 0 ? starPrice(b.avg, tt, SPLITS, VOLATILITY_PPM) : 0n }
  }

  return {
    c, state, httpSent, ledger, get, send, at, repos, extras,
    CLOSE, PRE,
    /** The close of `day` as it traded. */
    close: (day: ISODate): bigint => usd(CLOSE[day]!),
    /** The script's clock, for a caller outside the HTTP app (the Telegram button's handler). */
    today: () => http.today(),
    now: () => http.now!(),
    /** Every stored close of the ticker, by date. */
    stored: async (): Promise<Map<string, bigint>> => new Map((await repos.priceHistoryRepo.listForTicker(TICKER)).map((r) => [r.tradeDate, r.close])),
    install: () => { http.send = async (chat, text) => { httpSent.push(text); await realSend(chat, text) } },
    restore: () => { http.now = realNow; http.today = realToday; http.send = realSend },
    clock: (day: ISODate, hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number)
      const at = new Date(`${day}T00:00:00Z`)
      at.setUTCHours(h! + 5, m!)
      http.now = () => at
      http.today = () => day
    },
    job: (day: ISODate, last = false) => runIbMorning(deps(day), { last }),
    texts: () => sent.filter((s) => s.text.includes(TICKER)).map((s) => s.text),
    detail: () => get(`/ib/runs/${state.id}`),
    log: async (): Promise<any[]> => (await get(`/ib/runs/${state.id}/log?limit=50`)).entries,
    book: async (side: 'buy' | 'sell', shares: number, price: string, filledOn: ISODate, into: IbFill[] = ledger.fills) => {
      const res = await send('POST', `/ib/runs/${state.id}/fills`, { side, shares, price, filledOn })
      c.ok(res.status === 201, `POST /api/ib/runs/:id/fills ${side} ${shares} sh @ ${price} dated ${filledOn} -> 201`)
      into.push({ id: ++fillSeq, side, shares, price: usd(price), feeCents: 0, filledOn })
    },
    /** Settles `day` as nothing filled, so that the orders sent that day are not assumed filled. */
    settle: (day: ISODate) => repos.ibSettledDayRepo.mark(state.id, day, 'manual'),
    /** The order lines of a normal-mode day: main row, average row (first half only), quarter sell and take-profit. */
    normalLines: (day: ISODate, firstHalf: boolean): string[] => {
      const { b, star } = at(day)
      const main = star - 100n
      const n1 = UNIT / ((firstHalf ? 2n : 1n) * main)
      const held = BigInt(b.shares)
      const q = held / 4n
      const out = [row('buy', 'loc', 'main', n1, main)]
      if (firstHalf) out.push(row('buy', 'loc', 'average', UNIT / floorCents(b.avg) - n1, floorCents(b.avg)))
      if (q >= 1n) out.push(row('sell', 'loc', 'quarter', q, star))
      out.push(row('sell', 'limit', 'take-profit', held - q, ceilDiv(b.avg * 1_150_000n, 100_000_000n) * 100n))
      return out
    },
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
