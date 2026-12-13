import { t, type Lang } from '@st/telegram/i18n'
import type { VrCaptureOutcome } from '../domain/vr/capture'

/** The most dropped fills the message names; the rest are a count. */
export const VR_DROPPED_LISTED = 5

function droppedLines(fills: NonNullable<Exclude<VrCaptureOutcome, 'duplicate'>['droppedFills']>, lang: Lang): string[] {
  const lines = fills.slice(0, VR_DROPPED_LISTED).map((f) => t('vr-capture-dropped-fill', lang, {
    side: t(f.side === 'buy' ? 'vr-capture-side-buy' : 'vr-capture-side-sell', lang), shares: f.shares, price: f.price, date: f.date,
    order: f.orderPrice === null ? '' : t('vr-capture-order-part', lang, { price: f.orderPrice }), entry: t(`vr-capture-entry-${f.kind}`, lang),
  }))
  if (fills.length > VR_DROPPED_LISTED) lines.push(t('vr-capture-dropped-more', lang, { n: fills.length - VR_DROPPED_LISTED }))
  return lines
}

export function vrCaptureMessage(v: { runId: number; ticker: string; outcome: VrCaptureOutcome }, lang: Lang): string {
  const base = { id: v.runId, ticker: v.ticker }
  if (v.outcome === 'duplicate') return t('vr-capture-duplicate', lang, base)
  const { waiting, dropped, possibleDuplicates, droppedFills = [], setAside = 0 } = v.outcome
  const named = droppedLines(droppedFills, lang)
  const aside = setAside > 0 ? [t('vr-capture-set-aside', lang, { n: setAside })] : []
  if (waiting === 0) return [t('vr-capture-none', lang, { ...base, n: dropped }), ...named, ...aside].join('\n')
  const lines = [t('vr-capture-waiting', lang, { ...base, n: waiting })]
  if (dropped > 0) lines.push(t('vr-capture-dropped', lang, { n: dropped }), ...named)
  lines.push(...aside)
  if (possibleDuplicates > 0) lines.push(t('vr-capture-possible-dup', lang, { n: possibleDuplicates }))
  return lines.join('\n')
}
