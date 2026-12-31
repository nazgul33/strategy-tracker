import { t, type Lang } from './i18n'
import { usd } from './ib-format'
import type { IbStatusView } from './ib-views'
import { word } from './ib-words'

function todayLine(v: IbStatusView, lang: Lang): string {
  if (v.kind === null) return t('ib-no-log', lang)
  const mode = word('ib-day', v.kind, lang, { day: v.reverseDay })
  return v.t === null ? t('ib-today-no-t', lang, { mode }) : t('ib-today', lang, { mode, t: v.t })
}

/** The `/orders` block of a day whose orders are void. */
export function renderIbOrdersCancelled(v: { runId: number; ticker: string; date: string; cause: 'split' | 'pause' }, lang: Lang): string {
  return [t('ib-run-line', lang, { id: v.runId, ticker: v.ticker }), t(`ib-orders-cancelled-${v.cause}`, lang, { date: v.date })].join('\n')
}

export function renderIbStatus(v: IbStatusView, lang: Lang): string {
  const lines = [t('ib-run-line', lang, { id: v.runId, ticker: v.ticker })]
  if (v.paused !== null) lines.push(t(v.paused === 'split' ? 'ib-status-held' : 'ib-status-paused', lang))
  lines.push(t('ib-holdings', lang, { shares: v.shares, cash: usd(v.cashCents) }), todayLine(v, lang))
  if (v.assumedDays > 0) lines.push(v.assumedDays === 1 ? t('ib-status-assumed-one', lang) : t('ib-status-assumed', lang, { n: v.assumedDays }))
  if (v.waitingCount > 0) lines.push(v.waitingCount === 1 ? t('ib-status-waiting-one', lang) : t('ib-status-waiting', lang, { n: v.waitingCount }))
  return lines.join('\n')
}

/** The 04:30 line of a paused run with `days` assumed days to settle: no orders go out today, and where the days are settled. */
export function renderIbPausedDay(v: { name: string; ticker: string; days: number }, lang: Lang): string {
  return v.days === 1 ? t('ib-paused-day-one', lang, { name: v.name, ticker: v.ticker }) : t('ib-paused-day', lang, { name: v.name, ticker: v.ticker, n: v.days })
}
