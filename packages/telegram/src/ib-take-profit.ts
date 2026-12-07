import { t, type Lang } from './i18n'
import { candleTime } from './ib-assumed'
import { px } from './ib-words'

/** Where the price was seen: a stored candle (its start as an ISO instant, and its session) or the day's high alone. */
export type IbTakeProfitSeen = { by: 'candle'; at: string; session: 'pre' | 'regular' | 'post' } | { by: 'day-high'; high: bigint }
/** `settled`: the day is settled already, so nothing is assumed; the line then tells the owner to book the order if it filled. */
export interface IbTakeProfitView {
  name: string; ticker: string; price: bigint; shares: number; date: string; settled: boolean; seen: IbTakeProfitSeen
}

/** The one line a run is told per day when a take-profit price is first seen reached in the stored prices. */
export function renderIbTakeProfit(v: IbTakeProfitView, lang: Lang): string {
  const base = { name: v.name, ticker: v.ticker, price: px(v.price), shares: v.shares, date: v.date }
  const kind = v.settled ? 'ib-take-profit-settled' : 'ib-take-profit-assumed'
  if (v.seen.by === 'day-high') return t(`${kind}-high`, lang, { ...base, high: px(v.seen.high) })
  return t(kind, lang, { ...base, time: candleTime(v.seen.at), session: t(`ib-session-${v.seen.session}`, lang) })
}

/** The line that takes back a told take-profit: today's (`today`) or that of the past day `date`. */
export function renderIbTakeProfitWithdrawn(v: { name: string; ticker: string; price: bigint; date: string; today: boolean }, lang: Lang): string {
  return t(v.today ? 'ib-take-profit-withdrawn' : 'ib-take-profit-withdrawn-day', lang, { name: v.name, ticker: v.ticker, price: px(v.price), date: v.date })
}
