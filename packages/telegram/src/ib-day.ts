import { t, type Lang } from './i18n'
import { assumedDayBlocks, assumedSplitLines, type IbAssumedDayLine, type IbAssumedSplitLine } from './ib-assumed'
import { chunk } from './ib-format'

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
