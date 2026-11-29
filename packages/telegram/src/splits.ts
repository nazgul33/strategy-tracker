import { t, type Lang } from './i18n'

export interface SplitRecordedView {
  ticker: string; effectiveOn: string; numerator: number; denominator: number; replacedOwner: boolean
  /** The active and paused runs on the ticker: Infinite Buying runs, and the mean-reversion and VR runs. */
  ib: { id: number; name: string }[]; other: { id: number; name: string }[]
}

const runList = (runs: { id: number; name: string }[]): string => runs.map((r) => `#${r.id} ${r.name}`).join(', ')

/** The first line of the notice: what the provider reported, and whether it replaced a split entered by hand. */
export function renderSplitRecordedHead(v: Omit<SplitRecordedView, 'ib' | 'other'>, lang: Lang): string {
  return t(v.replacedOwner ? 'split-recorded-head-replaced' : 'split-recorded-head', lang, {
    ticker: v.ticker, num: v.numerator, den: v.denominator, date: v.effectiveOn,
  })
}

export function renderSplitRecorded(v: SplitRecordedView, lang: Lang): string {
  const lines = [renderSplitRecordedHead(v, lang)]
  if (v.ib.length) lines.push(t('split-recorded-ib', lang, { list: runList(v.ib) }))
  if (v.other.length) lines.push(t('split-recorded-other', lang, { list: runList(v.other) }))
  if (!v.ib.length && !v.other.length) lines.push(t('split-recorded-none', lang))
  return lines.join('\n')
}
