import { formatUsd } from '@st/core'
import { t, type Lang } from './i18n'
import { assumedDayBlocks, assumedSplitLines, candleTime, type IbAssumedDayLine, type IbAssumedSplitLine } from './ib-assumed'
import { px, word } from './ib-words'

export { renderIbTakeProfit, renderIbTakeProfitWithdrawn, type IbTakeProfitSeenBy, type IbTakeProfitView } from './ib-take-profit'
export { renderIbCycleEnds, renderIbCycleEndBlocked, type IbCycleEndView, type IbCycleEndBlockedView } from './ib-cycle-end'
export { ibAssumedThrough, type IbAssumedDayLine, type IbAssumedRowLine, type IbAssumedSplitLine } from './ib-assumed'

export interface IbOrderLine { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; remarks: string[] }
/**
 * The take-profit of the message's own day when the app already counts it: `assumed` (its price was reached in the stored candle starting at
 * `at`, an ISO instant, and the shares are assumed sold), `booked` (a fill is booked for it) or `misfit` (its price was reached but the sale
 * does not fit the books, so it is not counted).
 */
export type IbOrdersEarly = { why: 'assumed' | 'misfit'; shares: number; price: bigint; at: string; session: 'pre' | 'regular' | 'post' } | { why: 'booked' }
export interface IbOrdersView {
  runId: number; name: string; ticker: string; date: string; provisional: boolean; cycleSeq: number
  kind: 'first-buy' | 'first-half' | 'second-half' | 'reverse'; reverseDay: number; reverseEnteredOn: string | null; reverseReason: 't' | 'price' | null
  t: string; splits: number; starPpm: number | null; starPrice: bigint | null
  /** Set only when the plan's threshold is not N − 1: the mode line names it. */
  reverseAbove?: string
  ref: { price: bigint; source: 'premarket' | 'last-close' | 'provisional-close' }; lastClose: bigint
  shares: number; avg: bigint | null; cashCents: number
  orders: IbOrderLine[]; warnings: string[]
  /** These orders replace orders sent earlier the same day: the message says so right after its head line. */
  replacesSent?: boolean
  /** The orders they replace were provisional (no pre-market price, the last close stood in): the line after the replace line says why. */
  replacesProvisional?: boolean
  /** The day's take-profit the app already counts as filled: said right after the head line (and the replace line). */
  early?: IbOrdersEarly
  /** The recorded splits the run has not answered: each is explained right after the head line. */
  assumedSplits: IbAssumedSplitLine[]
  /** The answers whose ratio is not the recorded one, oldest first: each gets a line right after the assumed-split lines. Absent for none. */
  splitMismatches?: IbSplitMismatchLine[]
  /** The days whose fills are assumed, oldest first: each is explained after the assumed splits. */
  assumedDays: IbAssumedDayLine[]
}
export interface IbSplitMismatchLine { effectiveOn: string; ratioNum: number; ratioDen: number; recordedNum: number; recordedDen: number }
export interface IbSplitHoldView {
  runId: number; name: string; ticker: string; prevDate: string | null; prevClose: bigint | null; lastDate: string | null; lastClose: bigint | null
  /** What raised the hold: `premarket` words the two prices as the last close and the day's pre-market price; absent reads as the two closes. */
  trigger?: 'closes' | 'missing' | 'premarket'
  /** The New York time (HH:MM) of the newest orders sent today, when there are some: the `premarket` message then tells the owner to cancel them. */
  sentAt?: string | null
  /** The day's newest orders message is a provisional row: the message ends with the line that says to cancel those orders. */
  provisional?: boolean
}
export interface IbStatusView {
  runId: number; ticker: string; shares: number; cashCents: number; kind: string | null; reverseDay: number; t: string | null
  /** The open assumed days of the run's latest cycle. */
  assumedDays: number
  /** The run's waiting screenshot rows. */
  waitingCount: number
  /** null: active. */
  paused: 'owner' | 'split' | null
}

const MAX_CHUNK = 4000

const usd = (cents: number): string => (cents < 0 ? '-$' : '$') + formatUsd(BigInt(Math.abs(cents)) * 100n)

/** Star percent from ppm, integer maths: at most two decimals, trailing zeros trimmed, the sign kept unless the value rounds to zero. */
export function formatPct(ppm: number): string {
  const hundredths = Math.floor((Math.abs(ppm) + 50) / 100)
  const whole = Math.floor(hundredths / 100)
  const frac = String(hundredths % 100).padStart(2, '0').replace(/0+$/, '')
  return `${ppm < 0 && hundredths > 0 ? '-' : ''}${whole}${frac ? `.${frac}` : ''}%`
}

/**
 * Cuts a message into chunks of whole lines. An array is a block of lines kept in one chunk: when it does not fit the rest of the chunk
 * it moves whole to the next one, so no chunk starts in the middle of it. Only a block longer than a chunk is cut by line.
 */
function chunk(parts: (string | string[])[]): string[] {
  const chunks: string[] = []
  let cur = ''
  const add = (l: string): void => {
    const next = cur ? cur + '\n' + l : l
    if (next.length > MAX_CHUNK) {
      if (cur) chunks.push(cur)
      cur = l
    } else {
      cur = next
    }
  }
  for (const part of parts) {
    if (typeof part === 'string') {
      add(part)
      continue
    }
    const size = part.join('\n').length
    if (cur && size <= MAX_CHUNK && cur.length + 1 + size > MAX_CHUNK) {
      chunks.push(cur)
      cur = ''
    }
    for (const l of part) add(l)
  }
  if (cur) chunks.push(cur)
  return chunks.length ? chunks : ['']
}

function orderLine(o: IbOrderLine, lang: Lang): string {
  const remarks = o.remarks.length ? t('ib-order-remarks', lang, { list: o.remarks.map((r) => word('ib-remark', r, lang)).join('; ') }) : ''
  const params = { side: t(`ib-side-${o.side}`, lang), shares: o.shares, type: t(`ib-type-${o.type}`, lang), kind: word('ib-kind', o.kind, lang), remarks }
  return o.price === null ? t('ib-order-line-market', lang, params) : t('ib-order-line', lang, { ...params, price: px(o.price) })
}

const orderLines = (orders: IbOrderLine[], lang: Lang): string[] => (orders.length ? orders.map((o) => orderLine(o, lang)) : [t('ib-no-orders', lang)])

function modeLine(v: IbOrdersView, lang: Lang): string {
  if (v.kind !== 'reverse') return t('ib-mode', lang, { mode: t(`ib-day-${v.kind}`, lang) })
  const why = v.reverseReason === null ? ''
    : v.reverseReason === 't' && v.reverseAbove !== undefined ? t('ib-why-t-above', lang, { above: v.reverseAbove })
    : t(`ib-why-${v.reverseReason}`, lang)
  return t('ib-mode-reverse', lang, { day: v.reverseDay, since: v.reverseEnteredOn ?? '?', why })
}

function earlyLine(e: IbOrdersEarly | undefined, lang: Lang): string[] {
  if (e === undefined) return []
  if (e.why === 'booked') return [t('ib-orders-early-booked', lang)]
  return [t(`ib-orders-early-${e.why}`, lang, { shares: e.shares, price: px(e.price), time: candleTime(e.at), session: t(`ib-session-${e.session}`, lang) })]
}

function starLine(v: IbOrdersView, lang: Lang): string[] {
  if (v.starPrice === null) return []
  if (v.kind === 'reverse') return [t('ib-star-reverse', lang, { price: px(v.starPrice) })]
  return v.starPpm === null ? [] : [t('ib-star-normal', lang, { pct: formatPct(v.starPpm), price: px(v.starPrice) })]
}

export function renderIbOrders(v: IbOrdersView, lang: Lang): string[] {
  const lines: (string | string[])[] = [
    t('ib-orders-head', lang, { name: v.name, ticker: v.ticker, date: v.date, cycle: v.cycleSeq }),
    ...(v.replacesSent ? [t('ib-orders-replace', lang)] : []),
    ...(v.replacesSent && v.replacesProvisional ? [t('ib-orders-replace-provisional', lang)] : []),
    ...earlyLine(v.early, lang),
    ...assumedSplitLines(v.assumedSplits, lang),
    ...(v.splitMismatches ?? []).map((m) => t('ib-split-ratio-mismatch', lang, {
      date: m.effectiveOn, num: m.ratioNum, den: m.ratioDen, rnum: m.recordedNum, rden: m.recordedDen,
    })),
    ...assumedDayBlocks(v.assumedDays, lang),
    modeLine(v, lang),
    t('ib-t-line', lang, { t: v.t, splits: v.splits }),
    ...starLine(v, lang),
    t('ib-last-close', lang, { price: px(v.lastClose) }),
    t(`ib-ref-${v.ref.source}`, lang, { price: px(v.ref.price) }),
    v.avg === null
      ? t('ib-books-flat', lang, { cash: usd(v.cashCents) })
      : t('ib-books', lang, { cash: usd(v.cashCents), shares: v.shares, avg: px(v.avg) }),
    ...orderLines(v.orders, lang),
    ...v.warnings.map((w) => word('ib-warn', w, lang)),
  ]
  if (v.provisional) lines.push(t('ib-provisional', lang))
  return chunk(lines)
}

/** The hold has two triggers: only with both closes known did prices move like a split; otherwise no close is stored for the two days. */
export function renderIbSplitHold(v: IbSplitHoldView, lang: Lang): string {
  const text = splitHoldText(v, lang)
  return v.provisional ? `${text}\n${t('ib-skipped-provisional', lang)}` : text
}

function splitHoldText(v: IbSplitHoldView, lang: Lang): string {
  if (v.trigger === 'premarket') {
    const line = t('ib-split-premarket', lang, {
      lastDate: v.prevDate ?? '?', lastClose: v.prevClose === null ? '?' : px(v.prevClose), date: v.lastDate ?? '?', price: v.lastClose === null ? '?' : px(v.lastClose),
    })
    const cancel = v.sentAt ? [t('ib-split-sent-cancel', lang, { time: v.sentAt })] : []
    return [t('ib-split-head-premarket', lang, { name: v.name, ticker: v.ticker }), line, ...cancel, t('ib-split-answer', lang)].join('\n')
  }
  const moved = v.prevClose !== null && v.lastClose !== null
  const closes = v.prevClose !== null && v.lastClose !== null
    ? t('ib-split-closes', lang, { prevDate: v.prevDate ?? '?', prevClose: px(v.prevClose), lastDate: v.lastDate ?? '?', lastClose: px(v.lastClose) })
    : v.prevDate !== null && v.lastDate !== null
      ? t('ib-split-nobars', lang, { prevDate: v.prevDate, lastDate: v.lastDate })
      : t('ib-split-nobars-nodates', lang)
  return [t(moved ? 'ib-split-head' : 'ib-split-head-nobars', lang, { name: v.name, ticker: v.ticker }), closes, t('ib-split-answer', lang)].join('\n')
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
  const key = v.reason === undefined || v.reason === 'no-data' ? 'ib-skipped' : `ib-skipped-${v.reason}`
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

function todayLine(v: IbStatusView, lang: Lang): string {
  if (v.kind === null) return t('ib-no-log', lang)
  const mode = word('ib-day', v.kind, lang, { day: v.reverseDay })
  return v.t === null ? t('ib-today-no-t', lang, { mode }) : t('ib-today', lang, { mode, t: v.t })
}

export function renderIbStatus(v: IbStatusView, lang: Lang): string {
  const lines = [t('ib-run-line', lang, { id: v.runId, ticker: v.ticker })]
  if (v.paused !== null) lines.push(t(v.paused === 'split' ? 'ib-status-held' : 'ib-status-paused', lang))
  lines.push(t('ib-holdings', lang, { shares: v.shares, cash: usd(v.cashCents) }), todayLine(v, lang))
  if (v.assumedDays > 0) lines.push(v.assumedDays === 1 ? t('ib-status-assumed-one', lang) : t('ib-status-assumed', lang, { n: v.assumedDays }))
  if (v.waitingCount > 0) lines.push(v.waitingCount === 1 ? t('ib-status-waiting-one', lang) : t('ib-status-waiting', lang, { n: v.waitingCount }))
  return lines.join('\n')
}

/** The 04:30 line of a paused run with `days` assumed days to settle: no orders go out today, and where the days are settled. */
export function renderIbPausedDay(v: { name: string; ticker: string; days: number }, lang: Lang): string {
  return v.days === 1 ? t('ib-paused-day-one', lang, { name: v.name, ticker: v.ticker }) : t('ib-paused-day', lang, { name: v.name, ticker: v.ticker, n: v.days })
}

/** `early`: the take-profit of the block's own day the app already counts; its line comes last. */
export function renderIbOrdersBlock(v: { runId: number; ticker: string; date: string; orders: IbOrderLine[]; early?: IbOrdersEarly }, lang: Lang): string {
  return [t('ib-run-line', lang, { id: v.runId, ticker: v.ticker }), t('ib-orders-for', lang, { date: v.date }), ...orderLines(v.orders, lang), ...earlyLine(v.early, lang)].join('\n')
}
