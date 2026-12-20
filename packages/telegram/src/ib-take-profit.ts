import { t, type Lang } from './i18n'
import { candleTime } from './ib-assumed'
import { px } from './ib-words'

/** Where the price was seen: a stored candle (its start as an ISO instant, and its session) or the day's high alone. */
export type IbTakeProfitSeen = { by: 'candle'; at: string; session: 'pre' | 'regular' | 'post' } | { by: 'day-high'; high: bigint }
/**
 * `kind`: `assumed` (the sale is assumed), `settled` (the day is settled already, so nothing is assumed) or `misfit` (the run's fills do not
 * hold with the sale, so nothing is assumed); the last two tell the owner to book the order if it filled. An early day is always seen in a candle.
 */
export type IbTakeProfitSeenBy = { kind: 'assumed' | 'settled'; seen: IbTakeProfitSeen } | { kind: 'misfit'; seen: Extract<IbTakeProfitSeen, { by: 'candle' }> }
export type IbTakeProfitView = { name: string; ticker: string; price: bigint; shares: number; date: string } & IbTakeProfitSeenBy

/** The one line a run is told per day when a take-profit price is first seen reached in the stored prices. */
export function renderIbTakeProfit(v: IbTakeProfitView, lang: Lang): string {
  const base = { name: v.name, ticker: v.ticker, price: px(v.price), shares: v.shares, date: v.date }
  if (v.kind === 'misfit') return t('ib-take-profit-misfit', lang, { ...base, ...inCandle(v.seen, lang) })
  if (v.seen.by === 'day-high') return t(`ib-take-profit-${v.kind}-high`, lang, { ...base, high: px(v.seen.high) })
  return t(`ib-take-profit-${v.kind}`, lang, { ...base, ...inCandle(v.seen, lang) })
}

const inCandle = (seen: Extract<IbTakeProfitSeen, { by: 'candle' }>, lang: Lang) => ({ time: candleTime(seen.at), session: t(`ib-session-${seen.session}`, lang) })

/** The line that takes back a told take-profit: today's (`today`) or that of the past day `date`. */
export function renderIbTakeProfitWithdrawn(v: { name: string; ticker: string; price: bigint; date: string; today: boolean }, lang: Lang): string {
  return t(v.today ? 'ib-take-profit-withdrawn' : 'ib-take-profit-withdrawn-day', lang, { name: v.name, ticker: v.ticker, price: px(v.price), date: v.date })
}
