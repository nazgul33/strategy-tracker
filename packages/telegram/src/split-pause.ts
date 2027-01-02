import { formatUsd } from '@st/core'
import { t, type Lang } from './i18n'

interface OrderView {
  side: 'buy' | 'sell'; type: 'loc' | 'limit' | 'market' | 'stop'; shares: number; price: bigint | null
  then: { shares: number; price: bigint | null } | null
}
/** The server's `TodayAnswer`, which this package cannot import; a type test of the server holds the two together. */
export type TodayAnswerView =
  | { kind: 'sent'; same: boolean }
  | {
    kind: 'none'
    why: 'after-close' | 'not-trading' | 'before-morning' | 'no-price' | 'no-close' | 'prices-pending' | 'deleted-fills' | 'already-out' | 'own-pause'
      | 'step-due' | 'inactive' | 'nothing-due' | 'failed' | 'off'
  }
  | {
    kind: 'fill'; fills: { side: 'buy' | 'sell'; shares: number; price: bigint; waiting: boolean }[]; voided: OrderView[]
    numerator: number | null; denominator: number | null
  }

/** "Paused: split 2 for 1, not answered"; with no question, what is left to do. */
export function splitPauseLine(s: { found: string; numerator: number | null; denominator: number | null; question: boolean }, lang: Lang): string {
  const key = s.question ? 'split-pause-line' : 'split-pause-line-check'
  if (s.numerator === null || s.denominator === null) return t(`${key}-no-ratio`, lang)
  return t(key, lang, { num: s.numerator, den: s.denominator })
}

/** An order as a cancel list names it: "BUY LOC 14 @ 61.20", a market order without a price. */
export function splitOrderText(o: Pick<OrderView, 'side' | 'type' | 'shares' | 'price'>, lang: Lang): string {
  const named = { side: t(`split-pause-side-${o.side}`, lang), type: t(`split-pause-type-${o.type}`, lang), shares: o.shares }
  return o.price === null ? t('split-pause-order-market', lang, named) : t('split-pause-order', lang, { ...named, price: formatUsd(o.price) })
}

function fillAnswer(a: Extract<TodayAnswerView, { kind: 'fill' }>, lang: Lang): string {
  const fills = a.fills.map((f) => {
    const fill = t('today-fill-item', lang, { side: t(`split-pause-side-${f.side}`, lang), shares: f.shares, price: formatUsd(f.price) })
    return f.waiting ? t('today-fill-waiting', lang, { fill }) : fill
  }).join(', ')
  if (a.voided.length === 0) return t('today-fill', lang, { fills, voided: '', split: '' })
  const voided = t('today-fill-voided', lang, { voided: a.voided.map((o) => splitOrderText(o, lang)).join(', ') })
  // With a ratio, `then` is null when less than one share is left: such an order is among the voided ones only.
  const left = a.voided.flatMap((o) => (o.then === null ? [] : [o.then]))
  if (a.numerator === null || a.denominator === null || left.length === 0) return t('today-fill', lang, { fills, voided, split: '' })
  const figures = left.map((then) => (then.price === null
    ? t('today-fill-new-market', lang, { shares: then.shares })
    : t('today-fill-new', lang, { shares: then.shares, price: formatUsd(then.price) }))).join(', ')
  const split = t('today-fill-split', lang, { ratio: t('split-pause-ratio', lang, { num: a.numerator, den: a.denominator }), new: figures })
  return t('today-fill', lang, { fills, voided, split })
}

/** What follows the reply to an answer or a Resume; empty when there is nothing to add. `ticker` names the prices that are awaited. */
export function renderTodayAnswer(a: TodayAnswerView, lang: Lang, ticker?: string): string {
  if (a.kind === 'fill') return fillAnswer(a, lang)
  if (a.kind === 'sent') return a.same ? t('today-same', lang) : ''
  if (a.why === 'inactive' || a.why === 'off') return ''
  if (a.why === 'prices-pending') return t('today-prices-pending', lang, { ticker: ticker ?? t('today-ticker-unnamed', lang) })
  return t(`today-${a.why}`, lang)
}
