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
  /** The runs of all three strategies that a split stops and that wait for the owner's answer. */
  held: Run[]
  /** The runs of all three strategies that a split stopped and that wait for Resume. Absent: none. */
  paused?: Run[]
  /** The MR and VR runs that answered the split with the ratio and day the provider recorded: their answer stands. Absent: none. */
  answered?: Run[]
  /** The MR and VR runs that answered with another ratio or day, or "no split"; `answered` and `recorded` are the two, as the text says them. */
  answerDiffers: { run: Run; answered: string; recorded: string }[]
  /** The day of an owner's split recorded near this one, which may be the same split entered a day off; null for none. */
  nearOwnerSplit: string | null
  /** True when the split calendar was read lately and lists no entry near this split's day; absent or false says nothing. */
  notOnCalendar?: boolean
  /** Absent: true. False: the heads without "The stored prices were refreshed." */
  refreshed?: boolean
  /** The ratio the provider's row had before this record corrected it; null or absent for a record that is not an amendment. */
  amendedFrom?: { numerator: number; denominator: number } | null
  /** The splits recorded without a notice in the same group, oldest first. */
  older?: { effectiveOn: string; numerator: number; denominator: number }[]
  /** Runs trade the ticker but every one was left out: `split-recorded-none-affected` instead of `split-recorded-none`. */
  noneAffected?: boolean
  /** With `noneAffected`: the runs began before the split but it predates `splitHoldFrom`, so none is held: `split-notice-none-new` instead. */
  noneNew?: boolean
}

/** Runs as every split text lists them: `#id name`, joined by a comma. */
export const runList = (runs: Run[]): string => runs.map((r) => `#${r.id} ${r.name}`).join(', ')

/** The first line of the notice: what the provider reported, whether it corrected a ratio or replaced a split entered by hand, and whether the prices were refreshed.
 * A record with no stored price before it (`refreshed` false) has a plain head for each of the three kinds; an absent `refreshed` reads as refreshed. */
export function renderSplitRecordedHead(
  v: Pick<SplitRecordedView, 'ticker' | 'effectiveOn' | 'numerator' | 'denominator' | 'replacedOwner' | 'refreshed' | 'amendedFrom'>, lang: Lang,
): string {
  const refreshed = v.refreshed !== false
  const key = v.amendedFrom
    ? (refreshed ? 'split-amended-head' : 'split-amended-head-plain')
    : v.replacedOwner ? (refreshed ? 'split-recorded-head-replaced' : 'split-recorded-head-replaced-plain')
      : (refreshed ? 'split-recorded-head' : 'split-recorded-head-plain')
  return t(key, lang, {
    ticker: v.ticker, num: v.numerator, den: v.denominator, date: v.effectiveOn,
    oldNum: v.amendedFrom?.numerator ?? 0, oldDen: v.amendedFrom?.denominator ?? 0,
  })
}

export function renderSplitRecorded(v: SplitRecordedView, lang: Lang): string {
  const lines = [renderSplitRecordedHead(v, lang)]
  if (v.ib.length) {
    lines.push(v.amendedFrom
      ? t('split-amended-ib', lang, { num: v.numerator, den: v.denominator, list: runList(v.ib) })
      : t('split-recorded-ib', lang, { list: runList(v.ib) }))
  }
  if (v.ibAnswered.length) lines.push(t('split-recorded-ib-answered', lang, { list: runList(v.ibAnswered) }))
  if (v.ibMismatch.length) {
    const list = v.ibMismatch.map((r) => `#${r.id} ${r.name} (${r.ratioNum}-for-${r.ratioDen})`).join(', ')
    lines.push(t('split-recorded-ib-mismatch', lang, { list }))
  }
  if (v.held.length) lines.push(t('split-recorded-paused-answer', lang, { list: runList(v.held) }))
  if (v.paused?.length) lines.push(t('split-recorded-paused-resume', lang, { list: runList(v.paused) }))
  if (v.answered?.length) lines.push(t('split-recorded-answered', lang, { list: runList(v.answered) }))
  for (const d of v.answerDiffers) lines.push(t('split-recorded-answer-differs', lang, { id: d.run.id, name: d.run.name, answered: d.answered, recorded: d.recorded }))
  const listed = v.ib.length + v.ibAnswered.length + v.ibMismatch.length + v.held.length + (v.paused?.length ?? 0) + (v.answered?.length ?? 0) + v.answerDiffers.length
  if (listed === 0) lines.push(t(v.noneAffected === true ? (v.noneNew === true ? 'split-notice-none-new' : 'split-recorded-none-affected') : 'split-recorded-none', lang))
  if (v.nearOwnerSplit !== null) lines.push(t('split-recorded-near-owner', lang, { date: v.nearOwnerSplit }))
  if (v.notOnCalendar === true) lines.push(t('split-recorded-not-on-calendar', lang))
  const older = olderLine(v.older, lang)
  if (older !== null) lines.push(older)
  return lines.join('\n')
}

/** The notice for a split whose runs could not be listed: the head, `split-recorded-runs-unknown` and the older splits' line when there is one. */
export function renderSplitRecordedRunsUnknown(
  v: Pick<SplitRecordedView, 'ticker' | 'effectiveOn' | 'numerator' | 'denominator' | 'replacedOwner' | 'refreshed' | 'amendedFrom' | 'older'>, lang: Lang,
): string {
  const lines = [renderSplitRecordedHead(v, lang), t('split-recorded-runs-unknown', lang)]
  const older = olderLine(v.older, lang)
  if (older !== null) lines.push(older)
  return lines.join('\n')
}

// The line of the splits recorded without a notice in the same group; null when there are none.
function olderLine(older: SplitRecordedView['older'], lang: Lang): string | null {
  if (!older?.length) return null
  const list = older.map((o) => `${o.effectiveOn} ${t('ratio-split', lang, { num: o.numerator, den: o.denominator })}`).join(', ')
  return t('split-recorded-older', lang, { count: older.length, list })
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
