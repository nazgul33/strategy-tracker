import { prevTradingDay, type ISODate } from '@st/calendar'
import { t } from '@st/telegram/i18n'
import type { PriceBarStatusRow } from '../domain/repo-types'
import type { CollectOutcome } from '../market/price-bars'
import type { DayDeps } from '../pipeline/day'
import { nyNow } from '../pipeline/evening-closes'
import type { PriceBarsCounts } from '../pipeline/price-bars'
import { broadcastNotice } from './broadcast'

export type BarState = 'ok' | 'backfilling' | 'behind' | 'terms-changed' | 'no-candles' | 'not-collected'

/** The settings key that holds the New York day of the last candle notice. */
export const BAR_NOTICE_DAY = 'barNoticeDay'

/**
 * A ticker's candles, the first state that holds of these: `not-collected` (the job does not collect the ticker now: the caller
 * says so); `terms-changed` (the ticker is held, which the repository keeps); `no-candles` (no 30-minute candle at all and the
 * newest run had any outcome for it: `outcome`; with no outcome known the ticker has not had a run yet and is `backfilling`); `behind`
 * (its newest candle's day is before the last finished trading day, `prevTradingDay(today)`, whatever its backfill mark);
 * `backfilling` (its 30-minute backfill is not marked); `ok`.
 */
export function barState(
  row: Pick<PriceBarStatusRow, 'backfilled30m' | 'newestTradeDate30m' | 'held'>, lastFinishedDay: ISODate,
  outcome: CollectOutcome | undefined, collected: boolean,
): BarState {
  if (!collected) return 'not-collected'
  if (row.held) return 'terms-changed'
  if (row.newestTradeDate30m === null && outcome !== undefined) return 'no-candles'
  if (row.newestTradeDate30m === null) return 'backfilling' // no run has seen it yet (a restart): a mark may stand for a backfill that stored nothing
  if (row.newestTradeDate30m !== null && row.newestTradeDate30m < lastFinishedDay) return 'behind'
  if (!row.backfilled30m) return 'backfilling'
  return 'ok'
}

export type BarWhy = 'unknown-symbol' | 'request-failed' | 'nothing-new' | 'catching-up'

/**
 * Why a ticker is `behind` or has `no-candles`, from the newest run's outcome for it: the provider does not know the symbol
 * (`no-data`), its requests fail (`failed`), it answers with nothing to store (`stored`), or the app waits for a wider fetch or
 * a split record and goes on by itself (the four held outcomes). Null for any other state, for an outcome not known (no run
 * has served the ticker since the start) and for an outcome this list does not know.
 */
export function barWhy(state: BarState, outcome: CollectOutcome | undefined): BarWhy | null {
  if (state !== 'behind' && state !== 'no-candles') return null
  switch (outcome) {
    case 'no-data': return 'unknown-symbol'
    case 'failed': return 'request-failed'
    case 'stored': return 'nothing-new'
    case 'gap': case 'split-pending': case 'splits-changed': case 'terms-changed': return 'catching-up'
    default: return null
  }
}

/**
 * After a run that got as far as the tickers: one message a New York day, when a ticker of the run is behind, held for changed
 * terms or has no candle (a line for each, in that order). The day is remembered (`barNoticeDay`) only when the broadcast recorded a copy, so that a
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
    const named: Record<'behind' | 'terms-changed' | 'no-candles', string[]> = { behind: [], 'terms-changed': [], 'no-candles': [] }
    for (const row of await priceBars.repo.status()) {
      const outcome = result.outcomes[row.ticker]
      if (outcome === undefined) continue // not served by this run: judged by the status route, never by the notice
      const state = barState(row, lastFinished, outcome, true)
      if (state === 'behind' || state === 'terms-changed' || state === 'no-candles') named[state].push(row.ticker)
    }
    if (named.behind.length + named['terms-changed'].length + named['no-candles'].length === 0) return

    const lines: string[] = []
    if (named.behind.length > 0) lines.push(t('bars-behind', deps.digestLang, { tickers: named.behind.join(', ') }))
    if (named['terms-changed'].length > 0) lines.push(t('bars-terms-changed', deps.digestLang, { tickers: named['terms-changed'].join(', ') }))
    if (named['no-candles'].length > 0) lines.push(t('bars-no-candles', deps.digestLang, { tickers: named['no-candles'].join(', ') }))
    const { recorded } = await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
      null, lines.join('\n'), { kind: 'price-bars', label: '[price-bars] notice failed:' },
    )
    if (recorded >= 1) await priceBars.settings.set(BAR_NOTICE_DAY, today)
  } catch (e) {
    console.error('[price-bars] notice failed:', String(e))
  }
}
