import { prevTradingDay, type ISODate } from '@st/calendar'
import { t } from '@st/telegram/i18n'
import type { PriceBarStatusRow } from '../domain/repo-types'
import type { CollectOutcome } from '../market/price-bars'
import type { DayDeps } from '../pipeline/day'
import { nyNow } from '../pipeline/evening-closes'
import type { PriceBarsCounts } from '../pipeline/price-bars'
import { broadcastNotice } from './broadcast'

export type BarState = 'ok' | 'backfilling' | 'behind' | 'terms-changed'

/** The settings key that holds the New York day of the last candle notice. */
export const BAR_NOTICE_DAY = 'barNoticeDay'

/**
 * A ticker's candles: `terms-changed` when this run's outcome for it was that (nothing is stored of the state); else
 * `backfilling` until its 30-minute backfill is marked; else `behind` when it has no candle or its newest candle's day is
 * before the last finished trading day (`prevTradingDay(today)`); else `ok`.
 */
export function barState(
  row: Pick<PriceBarStatusRow, 'backfilled30m' | 'newestTradeDate30m'>, lastFinishedDay: ISODate, held: CollectOutcome | undefined,
): BarState {
  if (held === 'terms-changed') return 'terms-changed'
  if (!row.backfilled30m) return 'backfilling'
  if (row.newestTradeDate30m === null || row.newestTradeDate30m < lastFinishedDay) return 'behind'
  return 'ok'
}

/**
 * After a run that got as far as the tickers: one message a New York day, when a ticker of the run is behind or its
 * candles are not being stored. The day is remembered (`barNoticeDay`) only when the broadcast recorded a copy, so that a
 * message that reached nobody is tried again by the next run; when the day cannot be read nothing is sent, so that the
 * provider failing for a day never gives 34 messages. Never throws.
 */
export async function notifyPriceBars(deps: DayDeps, result: PriceBarsCounts): Promise<void> {
  try {
    const priceBars = deps.priceBars
    if (!priceBars) return
    const { today } = nyNow(deps)
    if ((await priceBars.settings.getAll())[BAR_NOTICE_DAY] === today) return

    const lastFinished = prevTradingDay(today)
    const behind: string[] = []
    const termsChanged: string[] = []
    for (const row of await priceBars.repo.status()) {
      const held = result.outcomes[row.ticker]
      if (held === undefined) continue
      const state = barState(row, lastFinished, held)
      if (state === 'behind') behind.push(row.ticker)
      else if (state === 'terms-changed') termsChanged.push(row.ticker)
    }
    if (behind.length === 0 && termsChanged.length === 0) return

    const lines: string[] = []
    if (behind.length > 0) lines.push(t('bars-behind', deps.digestLang, { tickers: behind.join(', ') }))
    if (termsChanged.length > 0) lines.push(t('bars-terms-changed', deps.digestLang, { tickers: termsChanged.join(', ') }))
    const { recorded } = await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
      null, lines.join('\n'), { kind: 'price-bars', label: '[price-bars] notice failed:' },
    )
    if (recorded >= 1) await priceBars.settings.set(BAR_NOTICE_DAY, today)
  } catch (e) {
    console.error('[price-bars] notice failed:', String(e))
  }
}
