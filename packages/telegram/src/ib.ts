import { t, type Lang } from './i18n'
import { assumedDayBlocks, assumedSplitLines, candleTime } from './ib-assumed'
import { chunk, formatPct, usd } from './ib-format'
import type { IbOrderLine, IbOrdersEarly, IbOrdersView } from './ib-views'
import { px, word } from './ib-words'

export { renderIbTakeProfit, renderIbTakeProfitWithdrawn, type IbTakeProfitSeenBy, type IbTakeProfitView } from './ib-take-profit'
export { renderIbCycleEnds, renderIbCycleEndBlocked, type IbCycleEndView, type IbCycleEndBlockedView } from './ib-cycle-end'
export { ibAssumedThrough, type IbAssumedDayLine, type IbAssumedRowLine, type IbAssumedSplitLine } from './ib-assumed'
export { formatPct } from './ib-format'
export type { IbOrderLine, IbOrdersEarly, IbOrdersView, IbSplitMismatchLine, IbSplitHoldView, IbStatusView } from './ib-views'
export { renderIbSplitHold, renderIbSkipped, renderIbWaiting, renderIbUnsentFinal, renderIbWaitingAfterCandles } from './ib-skipped'
export type { IbSkipReason, IbExpectedSplitLine, IbSplitBlockLine } from './ib-skipped'
export { renderIbStatus, renderIbPausedDay } from './ib-status'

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
  if (v.reverseEnteredOn === null) return t('ib-mode-reverse-nosince', lang, { day: v.reverseDay, why })
  return t('ib-mode-reverse', lang, { day: v.reverseDay, since: v.reverseEnteredOn, why })
}

function earlyLine(e: IbOrdersEarly | undefined, orders: readonly IbOrderLine[], lang: Lang): string[] {
  if (e === undefined) return []
  if (e.why === 'booked') {
    const sells = orders.find((o) => o.kind === 'take-profit')?.shares
    if (e.shares === undefined || sells === undefined) return [t('ib-orders-early-booked', lang)]
    return [e.shares >= sells ? t('ib-orders-early-booked-all', lang, { shares: e.shares }) : t('ib-orders-early-booked-part', lang, { shares: e.shares, left: sells - e.shares })]
  }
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
    ...earlyLine(v.early, v.orders, lang),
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


/** `early`: the take-profit of the block's own day the app already counts; its line comes last. */
export function renderIbOrdersBlock(v: { runId: number; ticker: string; date: string; orders: IbOrderLine[]; early?: IbOrdersEarly }, lang: Lang): string {
  return [t('ib-run-line', lang, { id: v.runId, ticker: v.ticker }), t('ib-orders-for', lang, { date: v.date }), ...orderLines(v.orders, lang), ...earlyLine(v.early, v.orders, lang)].join('\n')
}
