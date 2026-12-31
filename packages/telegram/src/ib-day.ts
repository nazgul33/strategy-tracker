import { t, type Lang } from './i18n'
import { assumedDayBlocks, assumedSplitLines, type IbAssumedDayLine, type IbAssumedSplitLine } from './ib-assumed'
import { chunk } from './ib-format'
import type { IbOrderLine } from './ib-views'
import { orderLine } from './ib-words'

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

/** The orders sent for `date` are void: cancel them at the broker. */
export function renderIbDayCancelled(v: IbDayCancelledView, lang: Lang): string {
  const { name, ticker, date } = v
  // Nothing writes a pause mark, so it has no text.
  if (v.by.cause === 'pause') throw new Error('ib day cancelled: no text for a pause')
  const head = v.by.cause === 'split'
    ? t('ib-day-cancelled-split', lang, { name, ticker, date, splitOn: v.by.splitOn })
    : t('ib-day-cancelled-jump', lang, { name, ticker, date })
  const list = v.orders === null ? [t('ib-day-cancelled-unreadable', lang)] : v.orders.map((o) => orderLine(o, lang))
  return [head, ...list, t('ib-day-cancelled-end', lang)].join('\n')
}
