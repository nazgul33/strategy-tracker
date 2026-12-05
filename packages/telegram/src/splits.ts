import { t, type Lang } from './i18n'
import { px } from './ib-words'

interface Run { id: number; name: string }

export interface SplitRecordedView {
  ticker: string; effectiveOn: string; numerator: number; denominator: number; replacedOwner: boolean
  /**
   * The active and paused Infinite Buying runs on the ticker, by what each does with the split: `ib` assumes it, `ibAnswered` keeps the answer
   * it already has for that day, `ibMismatch` answered with a split of another ratio (its own ratio is listed).
   */
  ib: Run[]; ibAnswered: Run[]; ibMismatch: (Run & { ratioNum: number; ratioDen: number })[]
  /** The active and paused mean-reversion and VR runs on the ticker. */
  other: Run[]
  /** The day of an owner's split recorded near this one, which may be the same split entered a day off; null for none. */
  nearOwnerSplit: string | null
  /** True when the split calendar was read lately and lists no entry near this split's day; absent or false says nothing. */
  notOnCalendar?: boolean
}

/** Runs as every split text lists them: `#id name`, joined by a comma. */
export const runList = (runs: Run[]): string => runs.map((r) => `#${r.id} ${r.name}`).join(', ')

/** The first line of the notice: what the provider reported, and whether it replaced a split entered by hand. */
export function renderSplitRecordedHead(v: Pick<SplitRecordedView, 'ticker' | 'effectiveOn' | 'numerator' | 'denominator' | 'replacedOwner'>, lang: Lang): string {
  return t(v.replacedOwner ? 'split-recorded-head-replaced' : 'split-recorded-head', lang, {
    ticker: v.ticker, num: v.numerator, den: v.denominator, date: v.effectiveOn,
  })
}

export function renderSplitRecorded(v: SplitRecordedView, lang: Lang): string {
  const lines = [renderSplitRecordedHead(v, lang)]
  if (v.ib.length) lines.push(t('split-recorded-ib', lang, { list: runList(v.ib) }))
  if (v.ibAnswered.length) lines.push(t('split-recorded-ib-answered', lang, { list: runList(v.ibAnswered) }))
  if (v.ibMismatch.length) {
    const list = v.ibMismatch.map((r) => `#${r.id} ${r.name} (${r.ratioNum}-for-${r.ratioDen})`).join(', ')
    lines.push(t('split-recorded-ib-mismatch', lang, { list }))
  }
  if (v.other.length) lines.push(t('split-recorded-other', lang, { list: runList(v.other) }))
  if (!v.ib.length && !v.ibAnswered.length && !v.ibMismatch.length && !v.other.length) lines.push(t('split-recorded-none', lang))
  if (v.nearOwnerSplit !== null) lines.push(t('split-recorded-near-owner', lang, { date: v.nearOwnerSplit }))
  if (v.notOnCalendar === true) lines.push(t('split-recorded-not-on-calendar', lang))
  return lines.join('\n')
}

/** The notice of a fractional move the provider reports no split for (`ib-split-fraction`): the ratio it looks like, its day, both prices and the runs it names. */
export function renderIbSplitFraction(
  v: { ticker: string; num: number; den: number; date: string; before: bigint; after: bigint; runs: Run[] }, lang: Lang,
): string {
  return t('ib-split-fraction', lang, {
    ticker: v.ticker, num: v.num, den: v.den, date: v.date, before: px(v.before), after: px(v.after), runs: runList(v.runs),
  })
}

export interface IbSplitMergeView { ticker: string; num: number; den: number; ownerOn: string; providerOn: string }

/** The owner's split and the provider's record of it a few days off were merged by themselves (`ib-split-merged`). */
export const renderIbSplitMerged = (v: IbSplitMergeView, lang: Lang): string => t('ib-split-merged', lang, { ...v })

/** The owner's split and the provider's record may be the same split and the owner decides (`ib-split-merge-ask`). */
export const renderIbSplitMergeAsk = (v: IbSplitMergeView, lang: Lang): string => t('ib-split-merge-ask', lang, { ...v })

/** A split ratio in words (`2-for-1`), or, when the calendar's text could not be read, the text as given. */
export function ratioLabel(numerator: number | null, denominator: number | null, text: string, lang: Lang): string {
  return numerator !== null && denominator !== null ? t('ratio-split', lang, { num: numerator, den: denominator }) : t('ratio-unread', lang, { text })
}
