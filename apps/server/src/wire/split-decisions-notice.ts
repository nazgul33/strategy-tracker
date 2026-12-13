import type { ISODate } from '@st/calendar'
import { langOf, t } from '@st/telegram/i18n'
import type { Lang } from '@st/telegram/i18n'
import { ratioLabel } from '@st/telegram/splits'
import { simBarTickers } from '../domain/bar-tickers'
import { loadSplitBoard, type SplitBoard, type SplitDecision } from '../domain/split-decisions'
import type { DayDeps } from '../pipeline/day'
import { nyNow } from '../pipeline/evening-closes'
import { tickerList } from '../pipeline/price-bars'
import { broadcastNotice } from './broadcast'

/**
 * The board of the tickers the candle job collects, read with the repositories of the candle job and the calendar job; null when
 * either is not wired (nothing is known of the calendar then). Throws when a repository does.
 */
export async function boardOf(deps: DayDeps, today: ISODate): Promise<SplitBoard | null> {
  const { priceBars, splitCalendar } = deps
  if (!priceBars || !splitCalendar) return null
  const tracked = (await tickerList(deps, splitCalendar.ownerTickers, () => simBarTickers(priceBars.repo, today), 'split decisions')).tickers.map((x) => x.ticker)
  return loadSplitBoard({
    repos: {
      splitCalendarRepo: splitCalendar.repo, priceSplitRepo: deps.repos.priceSplitRepo, priceBarRepo: priceBars.repo, priceHistoryRepo: deps.repos.priceHistoryRepo,
      ibRunRepo: deps.repos.ibRunRepo, ibCorrectionRepo: deps.repos.ibCorrectionRepo,
    },
    today,
    tracked,
  })
}

// What a decision's message says; null for an item already told (see `told` of the board's items).
function textOf(d: SplitDecision, lang: Lang): string | null {
  switch (d.kind) {
    case 'prices-changed':
      return d.askedAt === null ? t('decision-prices-changed', lang, { ticker: d.ticker }) : null
    case 'not-seen': {
      const e = d.entry
      if (d.told) return null
      const params = { ticker: e.ticker, ratio: ratioLabel(e.numerator, e.denominator, e.ratioText, lang), date: e.effectiveOn }
      return d.restartedOn === null ? t('decision-not-seen', lang, params) : t('decision-not-seen-restarted', lang, { ...params, restarted: d.restartedOn })
    }
    case 'ratios-differ': {
      const e = d.entry
      return !d.told
        ? t('decision-ratios-differ', lang, {
          ticker: e.ticker, calendarRatio: ratioLabel(e.numerator, e.denominator, e.ratioText, lang), date: e.effectiveOn,
          recordedRatio: ratioLabel(d.recorded.numerator, d.recorded.denominator, '', lang),
        })
        : null
    }
  }
}

/** A call that began longer ago than this and has not ended is taken as hung (the candle job's figure). */
const STUCK_AFTER_MS = 30 * 60 * 1000

let running: { token: object; startedAt: number } | null = null

/**
 * After a candle run that got as far as the tickers and after a read of the split calendar: one message for each open decision that
 * was not told yet (`prices-changed`, `not-seen`, `ratios-differ`), each ending by saying where to decide. The item's mark (`asked_at`
 * of the hold, or of the entry) is written only when the broadcast recorded a copy, so that a message that reached nobody is tried
 * again by the next run. A hold that has an explanation today is no decision: it is told on the day its explanation runs out.
 * Returns the number of items told and marked; one call at a time (a call while one is going returns 0, unless that one began more than
 * 30 minutes ago: it is taken as hung, logged, and this call takes over; the old call's end leaves the new call's guard alone). Never throws; an item that goes wrong is logged and the others go on.
 */
export async function notifySplitDecisions(deps: DayDeps): Promise<number> {
  // The candle run and the calendar read both call this and may overlap: both would read a mark as null and send the item twice.
  // A call while one is going returns at once; what is still untold is told by the next call.
  const now = Date.now()
  if (running !== null) {
    if (now - running.startedAt <= STUCK_AFTER_MS) return 0
    console.error(`[split-decisions] a call from ${new Date(running.startedAt).toISOString()} never finished; starting a new one`)
  }
  const mine = { token: {}, startedAt: now }
  running = mine
  let told = 0
  try {
    const { priceBars, splitCalendar } = deps
    const board = await boardOf(deps, nyNow(deps).today)
    if (!priceBars || !splitCalendar || board === null) return 0
    for (const d of board.decisions) {
      const text = textOf(d, langOf(deps.digestLang))
      if (text === null) continue
      const who = d.kind === 'prices-changed' ? { ticker: d.ticker } : { ticker: d.entry.ticker, effectiveOn: d.entry.effectiveOn }
      try {
        const { recorded } = await broadcastNotice(
          { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
          null, text, { kind: 'split-decision', label: '[split-decisions] notice failed:', extra: { decision: d.kind, ...who } },
        )

        if (recorded < 1) continue
        if (d.kind === 'prices-changed') await priceBars.repo.tickers.markAsked(d.ticker)
        else await splitCalendar.repo.mark(d.entry.id, 'asked')
        told++
      } catch (e) {
        console.error('[split-decisions] notice failed:', d.kind, who, String(e))
      }
    }
  } catch (e) {
    console.error('[split-decisions] notice failed:', String(e))
  } finally {
    if (running?.token === mine.token) running = null
  }
  return told
}
