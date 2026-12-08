import { t, type Lang } from './i18n'
import { px, word } from './ib-words'

export interface IbCycleEndView {
  name: string; ticker: string; seq: number; endsOn: string
  book: { date: string; fills: { side: 'buy' | 'sell'; kind: string; shares: number; price: bigint }[] }[]
  /** The press was a Confirm whose end changed: the changed line heads the warning. */
  changed?: boolean
}

/**
 * The warning before a press ends a cycle: the changed line when a Confirm found the end changed, the head, the days the press books as assumed (one line each, a day with nothing filled says so)
 * under a line that introduces them, then the ask. Without days to book there is no such line.
 */
export function renderIbCycleEnds(v: IbCycleEndView, lang: Lang): string {
  const fill = (f: IbCycleEndView['book'][number]['fills'][number]) =>
    t('ib-cycle-ends-fill', lang, { kind: word('ib-kind', f.kind, lang), side: t(`ib-side-${f.side}`, lang), shares: f.shares, price: px(f.price) })
  const day = (d: IbCycleEndView['book'][number]) =>
    d.fills.length === 0 ? t('ib-cycle-ends-day-none', lang, { date: d.date }) : t('ib-cycle-ends-day', lang, { date: d.date, fills: d.fills.map(fill).join(', ') })
  return [
    ...(v.changed === true ? [t('ib-cycle-ends-changed', lang)] : []),
    t('ib-cycle-ends-head', lang, { name: v.name, ticker: v.ticker, seq: v.seq, date: v.endsOn }),
    ...(v.book.length > 0 ? [t('ib-cycle-ends-books', lang), ...v.book.map(day)] : []),
    t('ib-cycle-ends-ask', lang),
  ].join('\n')
}

export interface IbCycleEndBlockedView {
  name: string; ticker: string; seq: number
  days: { date: string; why: 'flagged' | 'wait-close' | 'sale-before-close' | 'rows-waiting' }[]
}

/** The reply to a press whose end cannot be booked: the head, then one line per day that must be settled first. */
export const renderIbCycleEndBlocked = (v: IbCycleEndBlockedView, lang: Lang): string =>
  [t('ib-cycle-end-blocked', lang, { name: v.name, ticker: v.ticker, seq: v.seq }), ...v.days.map((d) => t(`ib-cycle-end-why-${d.why}`, lang, { date: d.date }))].join('\n')
