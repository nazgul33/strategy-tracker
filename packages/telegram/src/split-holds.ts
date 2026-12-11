import { formatUsd } from '@st/core'
import { t, type Lang } from './i18n'

/** The run a split hold text is about: `strategy` is the label shown (`MR` or `VR`); no ratio (null) is named "ratio unknown". */
export interface SplitHoldRunView {
  strategy: 'MR' | 'VR'; runId: number; name: string; ticker: string; effectiveOn: string; numerator: number | null; denominator: number | null
}

/** A view whose split has a ratio: the question and the figures answer are reached only with one. */
export type SplitHoldRatioView = SplitHoldRunView & { numerator: number; denominator: number }

export interface SplitHoldQuestionView extends SplitHoldRatioView {
  source: 'calendar' | 'provider' | 'owner'
  sharesBefore: number; sharesAfter: number; cashInLieuCents: number
}

export interface SplitHoldAnswerView extends SplitHoldRunView {
  kind: 'confirmed' | 'edited' | 'none' | 'auto'
  sharesBefore: number; sharesAfter: number | null; cashInLieuCents: number
}

const cash = (cents: number): string => `$${formatUsd(BigInt(cents) * 100n)}`

const known = (v: SplitHoldRunView): v is SplitHoldRatioView => v.numerator !== null && v.denominator !== null

/** The ratio as the lines name it: `1-for-10`, or "ratio unknown" when the split was listed without one. */
const ratio = (v: SplitHoldRunView, lang: Lang): string =>
  known(v) ? t('ratio-split', lang, { num: v.numerator, den: v.denominator }) : t('split-hold-ratio-unknown', lang)

const head = (v: SplitHoldRunView, lang: Lang) => ({
  strategy: v.strategy, id: v.runId, name: v.name, ticker: v.ticker, date: v.effectiveOn,
  ratio: ratio(v, lang),
})

const withRatio = (v: SplitHoldRatioView, lang: Lang) => ({ ...head(v, lang), numerator: v.numerator, denominator: v.denominator })

/** The question a held run asks: the split and its source, the pre-fill (an estimate), and where to edit the figures. */
export function renderSplitHoldQuestion(v: SplitHoldQuestionView, lang: Lang): string {
  return t('split-hold-question', lang, {
    ...withRatio(v, lang), source: t(`split-hold-source-${v.source}`, lang), before: v.sharesBefore, after: v.sharesAfter, cash: cash(v.cashInLieuCents),
  })
}

/** The question for a hold with no ratio: the split is listed, its ratio is not known, and the answer is on the run's page or "no split". */
export const renderSplitHoldNoRatioQuestion = (v: SplitHoldRunView, lang: Lang): string =>
  t('split-hold-question-no-ratio', lang, { ticker: v.ticker, date: v.effectiveOn, strategy: v.strategy, id: v.runId, name: v.name })

/** The figures a Confirm press finds now when its button carried other cash: what the owner answers on the run's page, or on a fresh question. */
export const renderSplitHoldFigures = (p: { sharesBefore: number; sharesAfter: number; cashInLieuCents: number }, lang: Lang): string =>
  t('split-hold-figures', lang, { before: p.sharesBefore, after: p.sharesAfter, cash: cash(p.cashInLieuCents) })

/** The stored answer, as the reply to a press and to a second press says it. */
export function renderSplitHoldAnswer(v: SplitHoldAnswerView, lang: Lang): string {
  if (v.kind === 'auto' && !known(v)) return t('split-hold-answered-auto-unknown', lang, head(v, lang))
  if (v.kind === 'none' || v.sharesAfter === null) {
    return known(v) ? t('split-hold-answered-none', lang, withRatio(v, lang)) : t('split-hold-answered-none-unknown', lang, head(v, lang))
  }
  // only a confirmed or edited answer is left here: the owner's figures come with a ratio (an edit of a ratio-less hold must enter one), so a stored one without it is a bug to see, not a text to print around
  if (!known(v)) throw new Error(`split answer with figures and no ratio: run ${v.runId}, ${v.effectiveOn}`)
  return t('split-hold-answered', lang, { ...withRatio(v, lang), before: v.sharesBefore, after: v.sharesAfter, cash: cash(v.cashInLieuCents) })
}

/** The one line a held run adds to its digest or cycle message. */
export const renderSplitHoldDigestLine = (v: SplitHoldRunView, lang: Lang): string => t('split-hold-digest-line', lang, head(v, lang))

/** The one line for a run that held no shares on the split's day and answered by itself. */
export const renderSplitHoldAutoLine = (v: SplitHoldRunView, lang: Lang): string => t('split-hold-auto-line', lang, head(v, lang))

/** The line `/status` and `/orders` give a held run. */
export const renderSplitHoldStatusLine = (v: SplitHoldRunView, lang: Lang): string => t('split-hold-status-line', lang, head(v, lang))
