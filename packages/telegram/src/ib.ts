import { formatUsd } from '@st/core'
import { CATALOG, t, type Lang } from './i18n'

export interface IbAssumedSplitLine {
  effectiveOn: string; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'
  sharesBefore: number; avgBefore: bigint | null; shares: number; avg: bigint | null
}
export interface IbOrderLine { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; remarks: string[] }
export interface IbOrdersView {
  runId: number; name: string; ticker: string; date: string; provisional: boolean; cycleSeq: number
  kind: 'first-buy' | 'first-half' | 'second-half' | 'reverse'; reverseDay: number; reverseEnteredOn: string | null; reverseReason: 't' | 'cash' | null
  t: string; splits: number; starPpm: number | null; starPrice: bigint | null
  ref: { price: bigint; source: 'premarket' | 'last-close' | 'provisional-close' }; lastClose: bigint
  shares: number; avg: bigint | null; cashCents: number
  orders: IbOrderLine[]; warnings: string[]
  /** The recorded splits the run has not answered: each is explained right after the head line. */
  assumedSplits: IbAssumedSplitLine[]
}
export interface IbSplitHoldView { runId: number; name: string; ticker: string; prevDate: string | null; prevClose: bigint | null; lastDate: string | null; lastClose: bigint | null }
export interface IbStatusView { runId: number; ticker: string; shares: number; cashCents: number; kind: string | null; reverseDay: number; t: string | null }

const MAX_CHUNK = 4000

const usd = (cents: number): string => (cents < 0 ? '-$' : '$') + formatUsd(BigInt(Math.abs(cents)) * 100n)
const px = (price: bigint): string => '$' + formatUsd(price)

/** A catalog word for `prefix-value`, or the value itself when the catalog has none. */
const word = (prefix: string, value: string, lang: Lang, params?: Record<string, string | number>): string =>
  CATALOG[`${prefix}-${value}`] ? t(`${prefix}-${value}`, lang, params) : value

/** Star percent from ppm, integer maths: at most two decimals, trailing zeros trimmed, the sign kept unless the value rounds to zero. */
export function formatPct(ppm: number): string {
  const hundredths = Math.floor((Math.abs(ppm) + 50) / 100)
  const whole = Math.floor(hundredths / 100)
  const frac = String(hundredths % 100).padStart(2, '0').replace(/0+$/, '')
  return `${ppm < 0 && hundredths > 0 ? '-' : ''}${whole}${frac ? `.${frac}` : ''}%`
}

function chunk(lines: string[]): string[] {
  const chunks: string[] = []
  let cur = ''
  for (const l of lines) {
    const add = cur ? cur + '\n' + l : l
    if (add.length > MAX_CHUNK) {
      if (cur) chunks.push(cur)
      cur = l
    } else {
      cur = add
    }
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
  return t('ib-mode-reverse', lang, {
    day: v.reverseDay, since: v.reverseEnteredOn ?? '?', why: v.reverseReason === null ? '' : t(`ib-why-${v.reverseReason}`, lang),
  })
}

function starLine(v: IbOrdersView, lang: Lang): string[] {
  if (v.starPrice === null) return []
  if (v.kind === 'reverse') return [t('ib-star-reverse', lang, { price: px(v.starPrice) })]
  return v.starPpm === null ? [] : [t('ib-star-normal', lang, { pct: formatPct(v.starPpm), price: px(v.starPrice) })]
}

function assumedSplitLine(s: IbAssumedSplitLine, lang: Lang): string {
  const split = { num: s.ratioNum, den: s.ratioDen, date: s.effectiveOn }
  if (s.avg === null || s.avgBefore === null) return t(s.source === 'owner' ? 'ib-assumed-split-owner-flat' : 'ib-assumed-split-flat', lang, split)
  const books = { shares: s.shares, avg: px(s.avg), sharesBefore: s.sharesBefore, avgBefore: px(s.avgBefore) }
  return t(s.source === 'owner' ? 'ib-assumed-split-owner' : 'ib-assumed-split', lang, { ...split, ...books })
}

/** One line per assumed split, then once how to answer; nothing without one. */
const assumedSplitLines = (splits: IbAssumedSplitLine[], lang: Lang): string[] =>
  splits.length ? [...splits.map((s) => assumedSplitLine(s, lang)), t('ib-assumed-split-how', lang)] : []

export function renderIbOrders(v: IbOrdersView, lang: Lang): string[] {
  const lines = [
    t('ib-orders-head', lang, { name: v.name, ticker: v.ticker, date: v.date, cycle: v.cycleSeq }),
    ...assumedSplitLines(v.assumedSplits, lang),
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
  const moved = v.prevClose !== null && v.lastClose !== null
  const closes = v.prevClose !== null && v.lastClose !== null
    ? t('ib-split-closes', lang, { prevDate: v.prevDate ?? '?', prevClose: px(v.prevClose), lastDate: v.lastDate ?? '?', lastClose: px(v.lastClose) })
    : v.prevDate !== null && v.lastDate !== null
      ? t('ib-split-nobars', lang, { prevDate: v.prevDate, lastDate: v.lastDate })
      : t('ib-split-nobars-nodates', lang)
  return [t(moved ? 'ib-split-head' : 'ib-split-head-nobars', lang, { name: v.name, ticker: v.ticker }), closes, t('ib-split-answer', lang)].join('\n')
}

export type IbSkipReason = 'no-data' | 'no-funds' | 'unsettled' | 'split-pending'

export function renderIbSkipped(v: { runId: number; name: string; ticker: string; date: string; reason?: IbSkipReason }, lang: Lang): string {
  const key = v.reason === undefined || v.reason === 'no-data' ? 'ib-skipped' : `ib-skipped-${v.reason}`
  return t(key, lang, { name: v.name, ticker: v.ticker, date: v.date })
}

export function renderIbStatus(v: IbStatusView, lang: Lang): string {
  const lines = [t('ib-run-line', lang, { id: v.runId, ticker: v.ticker }), t('ib-holdings', lang, { shares: v.shares, cash: usd(v.cashCents) })]
  if (v.kind === null) return [...lines, t('ib-no-log', lang)].join('\n')
  const mode = word('ib-day', v.kind, lang, { day: v.reverseDay })
  return [...lines, v.t === null ? t('ib-today-no-t', lang, { mode }) : t('ib-today', lang, { mode, t: v.t })].join('\n')
}

export function renderIbOrdersBlock(v: { runId: number; ticker: string; date: string; orders: IbOrderLine[] }, lang: Lang): string {
  return [t('ib-run-line', lang, { id: v.runId, ticker: v.ticker }), t('ib-orders-for', lang, { date: v.date }), ...orderLines(v.orders, lang)].join('\n')
}
