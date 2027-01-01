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

/** A placeholder in English until the replies are written. */
export function renderTodayAnswer(a: TodayAnswerView, _lang: Lang): string {
  return `Today's orders: ${a.kind}`
}
