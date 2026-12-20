import { prevTradingDay, type ISODate } from '@st/calendar'
import { langOf, t } from '@st/telegram/i18n'
import type { MsgKey } from '@st/telegram/i18n'
import type { PriceBarStatusRow } from '../domain/repo-types'
import { calendarRead } from '../domain/split-calendar-read'
import { readRefusal } from '../domain/split-calendar-refusal'
import { explanationOf } from '../domain/split-decisions'
import type { CollectOutcome } from '../market/price-bars'
import type { DayDeps } from '../pipeline/day'
import { nyNow } from '../pipeline/evening-closes'
import type { PriceBarsCounts } from '../pipeline/price-bars'
import { todayEt } from './deps'
import { broadcastNotice } from './broadcast'
import { boardOf } from './split-decisions-notice'

export type BarState = 'ok' | 'backfilling' | 'behind' | 'failing' | 'terms-changed' | 'no-candles' | 'not-collected'

/** The settings key that holds the New York day of the last candle notice. */
export const BAR_NOTICE_DAY = 'barNoticeDay'

/** A ticker whose last this many runs in a row ended `failed` or `no-data` reads `failing`. */
export const FAILING_AFTER_RUNS = 4

/**
 * A ticker's candles, the first state that holds of these: `not-collected` (the job does not collect the ticker now: the caller
 * says so); `terms-changed` (the ticker is held, which the repository keeps); `no-candles` (no 30-minute candle at all and the
 * newest run had any outcome for it: `outcome`; with no outcome known the ticker has not had a run yet and is `backfilling`); `behind`
 * (its newest candle's day is before the last finished trading day, `prevTradingDay(today)`, whatever its backfill mark);
 * `failing` (it has candles that are not behind and its last `FAILING_AFTER_RUNS` runs in a row failed: `failStreak`, which the
 * repository keeps); `backfilling` (its 30-minute backfill is not marked); `ok`.
 */
export function barState(
  row: Pick<PriceBarStatusRow, 'backfilled30m' | 'newestTradeDate30m' | 'held'> & Partial<Pick<PriceBarStatusRow, 'failStreak'>>,
  lastFinishedDay: ISODate, outcome: CollectOutcome | undefined, collected: boolean,
): BarState {
  if (!collected) return 'not-collected'
  if (row.held) return 'terms-changed'
  if (row.newestTradeDate30m === null && outcome !== undefined) return 'no-candles'
  if (row.newestTradeDate30m === null) return 'backfilling' // no run has seen it yet (a restart): a mark may stand for a backfill that stored nothing
  if (row.newestTradeDate30m < lastFinishedDay) return 'behind'
  if ((row.failStreak ?? 0) >= FAILING_AFTER_RUNS) return 'failing'
  if (!row.backfilled30m) return 'backfilling'
  return 'ok'
}

export type BarWhy = 'unknown-symbol' | 'request-failed' | 'nothing-new' | 'catching-up'

/**
 * Why a ticker is `behind`, `failing` or has `no-candles`, from the newest run's outcome for it: the provider does not know the symbol
 * (`no-data`), its requests fail (`failed`), it answers with nothing to store (`stored`), or the app waits for a wider fetch or
 * a split record and goes on by itself (the four held outcomes). Null for any other state, for an outcome not known (no run
 * has served the ticker) and for an outcome this list does not know.
 */
export function barWhy(state: BarState, outcome: CollectOutcome | undefined): BarWhy | null {
  if (state !== 'behind' && state !== 'no-candles' && state !== 'failing') return null
  switch (outcome) {
    case 'no-data': return 'unknown-symbol'
    case 'failed': return 'request-failed'
    case 'stored': return 'nothing-new'
    case 'gap': case 'split-pending': case 'splits-changed': case 'terms-changed': return 'catching-up'
    default: return null
  }
}

/**
 * After a run that got as far as the tickers: one message a New York day, when a ticker of the run is behind, failing, held for
 * changed terms, has no candle or has recovered from a hold, when a decision of the split calendar is open or when the split
 * calendar could not be read for two days or is refused. Its lines, in this order: behind (a ticker of the source `sim` is not named here, nor
 * under failing or no candle); failing; held with no explanation (the owner decides); held with an explanation (nothing to do); no
 * candle; the tickers of the open calendar decisions (`TICKER (calendar)`; a hold nothing explains is named by its own line); the
 * tickers released from a hold (any source, sorted); the calendar's refusal (`bars-calendar-refused`, or `bars-calendar-kept` after the owner chose to keep
 * refusing), which replaces the line of its last read, as the refusal is why that read is old. A refusal is a reason to send. The day is remembered (`barNoticeDay`) only when
 * the broadcast recorded a copy, so that a message that reached nobody is tried again by the next run, and only then are the
 * told releases cleared (a stamp that changed since it was read is kept); when the day cannot be read nothing is sent, so that
 * the provider failing for a day never gives 34 messages. Never throws.
 */
export async function notifyPriceBars(deps: DayDeps, result: PriceBarsCounts): Promise<void> {
  try {
    const priceBars = deps.priceBars
    if (!priceBars) return
    const { at, today } = nyNow(deps)
    if ((await priceBars.settings.getAll())[BAR_NOTICE_DAY] === today) return

    const lastFinished = prevTradingDay(today)
    const calendar = deps.splitCalendar
    const named: Record<'behind' | 'failing' | 'unexplained' | 'explained' | 'no-candles' | 'released', string[]> = { behind: [], failing: [], unexplained: [], explained: [], 'no-candles': [], released: [] }
    const releases: Array<{ ticker: string; at: number }> = []
    for (const row of await priceBars.repo.status()) {
      const outcome = result.outcomes[row.ticker]
      if (outcome === undefined) continue // not served by this run: judged by the status route, never by the notice
      const state = barState(row, lastFinished, outcome, true)
      // a ticker only a simulation keeps is not named as behind, failing or without candles: the owner cannot take it off a list, and
      // its candles are removed after 60 days unused anyway
      if (state === 'behind' || state === 'failing' || state === 'no-candles') { if (row.source !== 'sim') named[state].push(row.ticker) }
      else if (state === 'terms-changed') {
        const explanation = await explanationOf({ splitCalendarRepo: calendar?.repo, priceSplitRepo: deps.repos.priceSplitRepo }, row, today)
        named[explanation === null ? 'unexplained' : 'explained'].push(row.ticker)
      }
      // a recovery is told whatever the source: it is never a list the owner should prune
      if (!row.held && row.releasedAt !== null) { named.released.push(row.ticker); releases.push({ ticker: row.ticker, at: row.releasedAt }) }
    }
    named.released.sort()
    const items = [...new Set((await boardOf(deps, today))?.decisions.flatMap((d) => (d.kind === 'prices-changed' ? [] : [d.entry.ticker])) ?? [])].sort()
    const stored = calendar ? await calendar.settings.getAll() : null
    const read = stored ? calendarRead(stored, at) : null
    const refusal = stored ? readRefusal(stored) : null
    const stale = read?.stale === true
    if (Object.values(named).every((tickers) => tickers.length === 0) && items.length === 0 && !stale && refusal === null) return

    const lang = langOf(deps.digestLang)
    const lines: string[] = []
    const line = (key: MsgKey, tickers: string[]) => { if (tickers.length > 0) lines.push(t(key, lang, { tickers: tickers.join(', ') })) }
    line('bars-behind', named.behind)
    line('bars-failing', named.failing)
    line('bars-terms-changed', named.unexplained)
    line('bars-terms-explained', named.explained)
    line('bars-no-candles', named['no-candles'])
    if (items.length > 0) lines.push(t('bars-decisions', lang, { items: items.map((x) => `${x} (calendar)`).join(', ') }))
    line('bars-released', named.released)
    if (refusal !== null) {
      const date = todayEt(new Date(refusal.since))
      lines.push(refusal.answer === 'keep' ? t('bars-calendar-kept', lang, { date, missing: refusal.missing }) : t('bars-calendar-refused', lang, { date, missing: refusal.missing, listed: refusal.listed }))
    } else if (read?.stale) lines.push(read.readAt === null ? t('bars-calendar-never', lang) : t('bars-calendar-stale', lang, { date: todayEt(new Date(read.readAt)) }))
    const { recorded } = await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
      null, lines.join('\n'), { kind: 'price-bars', label: '[price-bars] notice failed:' },
    )
    if (recorded < 1) return
    await priceBars.settings.set(BAR_NOTICE_DAY, today)
    // each told release is cleared only while its stamp is the one read; one that fails to clear does not stop the others
    for (const { ticker, at: stamp } of releases) {
      try { await priceBars.repo.tickers.clearReleased(ticker, stamp) } catch (e) { console.error('[price-bars] notice failed:', String(e)) }
    }
  } catch (e) {
    console.error('[price-bars] notice failed:', String(e))
  }
}
