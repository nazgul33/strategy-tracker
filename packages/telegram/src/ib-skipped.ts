import { t, type Lang, type MsgKey } from './i18n'
import { assumedDayBlocks, assumedSplitLines, type IbAssumedDayLine, type IbAssumedSplitLine } from './ib-assumed'
import { chunk } from './ib-format'
import type { IbSplitHoldView } from './ib-views'
import { px } from './ib-words'

/** The hold has two triggers: only with both closes known did prices move like a split; otherwise no close is stored for the two days. */
export function renderIbSplitHold(v: IbSplitHoldView, lang: Lang): string {
  const text = splitHoldText(v, lang)
  return v.provisional ? `${text}\n${t('ib-skipped-provisional', lang)}` : text
}

function splitHoldText(v: IbSplitHoldView, lang: Lang): string {
  if (v.trigger === 'premarket') {
    const { prevDate, prevClose, lastDate, lastClose } = v
    const line = prevDate !== null && prevClose !== null && lastDate !== null && lastClose !== null
      ? [t('ib-split-premarket', lang, { lastDate: prevDate, lastClose: px(prevClose), date: lastDate, price: px(lastClose) })]
      : []
    const cancel = v.sentAt ? [t('ib-split-sent-cancel', lang, { time: v.sentAt })] : []
    return [t('ib-split-head-premarket', lang, { name: v.name, ticker: v.ticker }), ...line, ...cancel, t('ib-split-answer', lang)].join('\n')
  }
  const { prevDate, prevClose, lastDate, lastClose } = v
  const moved = prevClose !== null && lastClose !== null
  // Both closes with a day missing: the closes line is left out, and the text does not say that no bars were found.
  const closes: string[] = moved
    ? prevDate !== null && lastDate !== null ? [t('ib-split-closes', lang, { prevDate, prevClose: px(prevClose), lastDate, lastClose: px(lastClose) })] : []
    : [prevDate !== null && lastDate !== null ? t('ib-split-nobars', lang, { prevDate, lastDate }) : t('ib-split-nobars-nodates', lang)]
  return [t(moved ? 'ib-split-head' : 'ib-split-head-nobars', lang, { name: v.name, ticker: v.ticker }), ...closes, t('ib-split-answer', lang)].join('\n')
}

export type IbSkipReason = 'no-data' | 'no-funds' | 'unsettled' | 'split-pending' | 'split-expected' | 'split-merge' | 'split-books'

/** The split calendar's entry a run waits on: its day and ratio, `null` parts and the calendar's own text when the ratio could not be read. */
export interface IbExpectedSplitLine { effectiveOn: string; numerator: number | null; denominator: number | null; ratioText: string }

/** The split a plan is blocked by (`split-merge`: an owner's and a provider's split that may be one; `split-books`: an assumed split that breaks the books). */
export type IbSplitBlockLine =
  | { kind: 'merge'; ownerOn: string; providerOn: string; num: number; den: number }
  | { kind: 'books'; effectiveOn: string; num: number; den: number }

type IbSkippedView = {
  runId: number; name: string; ticker: string; date: string; reason?: IbSkipReason; expected?: IbExpectedSplitLine; split?: IbSplitBlockLine
  /** For `unsettled`: the day whose close is not stored yet, when that is all the plan waits for. */
  closeDay?: string
}

/**
 * `expected` is required for the reason `split-expected`, whose line names the entry's day (not `date`) and ratio. `split` is required for
 * `split-merge` and `split-books` and must be of that kind. With `until` (the day's cutoff, `HH:MM`) every reason but `no-funds` gets the
 * retry line, and every reason the job holds the day for (all but `unsettled`) the held line too. `closeDay` words an `unsettled` head as a wait
 * for that day's close. With `provisional` the last line says that the provisional orders sent earlier for the day are to be cancelled.
 */
export function renderIbSkipped(v: IbSkippedView & { until?: string; provisional?: boolean }, lang: Lang): string {
  const text = skippedText(v, lang)
  return v.provisional ? `${text}\n${t('ib-skipped-provisional', lang)}` : text
}

function skippedText(v: IbSkippedView & { until?: string }, lang: Lang): string {
  const head = skippedHead(v, lang)
  if (v.until === undefined || v.reason === 'no-funds') return head
  const retry = t('ib-skipped-retry', lang, { until: v.until })
  return v.reason === 'unsettled' ? `${head} ${retry}` : `${head} ${retry} ${t('ib-skipped-held', lang)}`
}

function skippedHead(v: IbSkippedView, lang: Lang): string {
  if (v.reason === 'split-merge' || v.reason === 'split-books') {
    const { split } = v
    if (split === undefined || split.kind !== v.reason.slice('split-'.length)) throw new Error(`ib run ${v.runId}: no ${v.reason} split to word the skipped day of ${v.date}`)
    return t(`ib-skipped-${v.reason}`, lang, { name: v.name, ticker: v.ticker, date: v.date, ...split })
  }
  if (v.reason === 'split-expected') {
    if (v.expected === undefined) throw new Error(`ib run ${v.runId}: no calendar entry to word the skipped day of ${v.date}`)
    const { numerator, denominator, ratioText, effectiveOn } = v.expected
    const ratio = numerator === null || denominator === null
      ? t('ib-expected-ratio-unread', lang, { text: ratioText })
      : t('ib-expected-ratio', lang, { num: numerator, den: denominator })
    return t('ib-skipped-split-expected', lang, { name: v.name, ticker: v.ticker, date: effectiveOn, ratio })
  }
  if (v.reason === 'unsettled' && v.closeDay !== undefined) return t('ib-skipped-unsettled-close', lang, { name: v.name, ticker: v.ticker, date: v.date, day: v.closeDay })
  const key: MsgKey = v.reason === undefined || v.reason === 'no-data' ? 'ib-skipped' : `ib-skipped-${v.reason}`
  return t(key, lang, { name: v.name, ticker: v.ticker, date: v.date })
}

/**
 * The message of a run that waits to be settled: the skip line (with the retry line when `until` is given), then what it waits on as the
 * orders message words it (the assumed splits and the assumed days), cut into chunks; with `provisional` the provisional line closes it.
 */
export function renderIbWaiting(v: IbWaitingView & { until?: string; closeDay?: string; provisional?: boolean }, lang: Lang): string[] {
  const { provisional, ...view } = v
  return chunk([skippedText({ ...view, reason: 'unsettled' }, lang), ...waitingBody(view, lang), ...(provisional ? [t('ib-skipped-provisional', lang)] : [])])
}

/** The last message of a day whose orders never went out: the cutoff the app stopped at and the close the resend works until (both `HH:MM`). */
export function renderIbUnsentFinal(v: { name: string; ticker: string; date: string; until: string; close: string }, lang: Lang): string {
  return t('ib-unsent-final', lang, { name: v.name, ticker: v.ticker, date: v.date, until: v.until, close: v.close })
}

/**
 * The message of a run that waits to be settled when orders were sent for its day (`date`) before new price data of an earlier day moved the
 * cycle's end: its own head, then what `renderIbWaiting` has after its head.
 */
export function renderIbWaitingAfterCandles(v: IbWaitingView, lang: Lang): string[] {
  return chunk([t('ib-waiting-after-candles', lang, { name: v.name, ticker: v.ticker, date: v.date }), ...waitingBody(v, lang)])
}

type IbWaitingView = { runId: number; name: string; ticker: string; date: string; assumedSplits: IbAssumedSplitLine[]; assumedDays: IbAssumedDayLine[] }

// What a waiting message says after its head: the assumed splits, then the assumed days and how to settle them.
const waitingBody = (v: IbWaitingView, lang: Lang): (string | string[])[] => [...assumedSplitLines(v.assumedSplits, lang), ...assumedDayBlocks(v.assumedDays, lang, true)]
