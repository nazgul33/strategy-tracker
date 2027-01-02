import { t, type Lang } from './i18n'
import { assumedDayBlocks, assumedSplitLines, type IbAssumedDayLine, type IbAssumedSplitLine } from './ib-assumed'
import { chunk } from './ib-format'
import type { IbOrderLine } from './ib-views'
import { orderLine } from './ib-words'
import { splitOrderText, type OrderView } from './split-pause'

export interface IbBooksChangedView {
  name: string; ticker: string; date: string
  /** The cycle of the sent orders looks finished. */
  ended: boolean
  /** Only for a run that waits to be settled. */
  assumedSplits?: IbAssumedSplitLine[]; assumedDays?: IbAssumedDayLine[]
}

/** The orders sent for `date` no longer match the books; they stay as sent. The assumed splits and days are worded as a waiting message has them. */
export function renderIbBooksChanged(v: IbBooksChangedView, lang: Lang): string[] {
  return chunk([
    t('ib-books-changed', lang, { name: v.name, ticker: v.ticker, date: v.date }),
    ...(v.ended ? [t('ib-books-changed-ended', lang)] : []),
    ...assumedSplitLines(v.assumedSplits ?? [], lang),
    ...assumedDayBlocks(v.assumedDays ?? [], lang, true),
  ])
}

export interface IbDayCancelledView {
  name: string; ticker: string; date: string
  /** Why the orders are void; `jump`: the run is held because the price of today moved like a split. */
  by: { cause: 'split'; splitOn: string } | { cause: 'pause' } | { cause: 'jump' }
  /** Every order sent for the day; null when they cannot be read. */
  orders: IbOrderLine[] | null
}

/** The orders sent for `date` are void: cancel them at the broker. A jump ends with the question it waits on, as the run stays held until then. */
export function renderIbDayCancelled(v: IbDayCancelledView, lang: Lang): string {
  const { name, ticker, date } = v
  const paused = v.by.cause === 'pause'
  const head = v.by.cause === 'split'
    ? t('ib-day-cancelled-split', lang, { name, ticker, date, splitOn: v.by.splitOn })
    : t(paused ? 'ib-day-cancelled-pause' : 'ib-day-cancelled-jump', lang, { name, ticker, date })
  const list = v.orders === null ? [t('ib-day-cancelled-unreadable', lang)] : v.orders.map((o) => orderLine(o, lang))
  const end = paused ? 'ib-day-cancelled-end-pause' : v.by.cause === 'jump' ? 'ib-split-answer' : 'ib-day-cancelled-end'
  return [head, ...list, t('ib-day-cancelled-filled', lang), t(end, lang)].join('\n')
}

export interface IbAgainHead {
  ticker: string; runId: number
  /** The New York time at which the list this one replaces was fixed. */
  replacesAt: string
  /** That list's orders, which may still be at the broker; null when they cannot be read. */
  voided: OrderView[] | null
  /** The new list has the same orders. */
  same: boolean
}

/** What a day's second list of orders starts with: what it replaces, and what to do about the orders of the first. */
export function renderIbAgainHead(v: IbAgainHead, lang: Lang): string {
  const old = v.voided === null || v.voided.length > 0
  // With the same orders, what he has at the broker stands: nothing is replaced and nothing is to cancel.
  if (v.same) return [t('today-same', lang), ...(old ? [t('ib-again-filled-same', lang)] : [])].join('\n')
  const head = t('ib-again-head', lang, { ticker: v.ticker, id: v.runId, time: v.replacesAt })
  if (!old) return head
  const cancel = v.voided === null ? t('ib-day-cancelled-unreadable', lang)
    : t('ib-again-cancel', lang, { orders: v.voided.map((o) => splitOrderText(o, lang)).join(', ') })
  return [head, cancel, t('ib-again-filled', lang)].join('\n')
}
