import { t, type Lang } from '@st/telegram/i18n'
import type { IbCaptureOutcome } from '../domain/ib/capture'
import type { IbPendingLabel } from '../domain/ib/pending-labels'

const LABEL_ORDER: readonly IbPendingLabel[] = ['as-expected', 'differs', 'already-booked', 'not-expected', 'no-orders', 'not-checked']

export function ibCaptureMessage(v: { runId: number; ticker: string; outcome: IbCaptureOutcome }, lang: Lang): string {
  const base = { id: v.runId, ticker: v.ticker }
  if (v.outcome === 'duplicate') return t('ib-capture-duplicate', lang, base)
  const { waiting, dropped, possibleDuplicates, labels } = v.outcome
  if (waiting === 0) return t('ib-capture-none', lang, { ...base, n: dropped })
  const lines = [t('ib-capture-waiting', lang, { ...base, n: waiting })]
  const counted = LABEL_ORDER.filter((l) => labels[l] > 0).map((l) => t(`ib-capture-label-${l}`, lang, { n: labels[l] }))
  if (counted.length > 0) lines.push(t('ib-capture-labels', lang, { list: counted.join(', ') }))
  if (dropped > 0) lines.push(t('ib-capture-dropped', lang, { n: dropped }))
  if (possibleDuplicates > 0) lines.push(t('ib-capture-possible-dup', lang, { n: possibleDuplicates }))
  return lines.join('\n')
}
