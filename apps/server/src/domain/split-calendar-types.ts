import type { ISODate } from '@st/core'
import type { CalendarSplit } from '@st/market-data/split-calendar'

export interface SplitCalendarRow {
  id: number; ticker: string; effectiveOn: ISODate; numerator: number | null; denominator: number | null; ratioText: string
  source: 'nasdaq'; firstSeenAt: number; lastSeenAt: number; missed: number                    // instants in epoch ms; missed 2 or more is gone
  dismissedAt: number | null; askAfter: ISODate | null; acknowledgedAt: number | null          // the owner's decisions
  announcedAt: number | null; goneToldAt: number | null; askedAt: number | null                // what was told
}
export interface SplitCalendarRepo {
  /**
   * One transaction: every row inserted or updated (ratio, text, last_seen_at, missed = 0; no decision or told column is
   * touched); every stored row of the source dated on or after `from` that the answer lacks gets missed + 1. An empty answer
   * changes nothing.
   */
  applyAnswer(source: 'nasdaq', from: ISODate, rows: readonly CalendarSplit[]): Promise<void>
  isEmpty(): Promise<boolean>
  get(id: number): Promise<SplitCalendarRow | null>
  /** Ascending effectiveOn, then id. */
  listForTicker(ticker: string): Promise<SplitCalendarRow[]>
  /** The rows of these tickers dated on or after `from`, ascending effectiveOn, then id. */
  listForTickers(tickers: readonly string[], from: ISODate): Promise<SplitCalendarRow[]>
  /** dismissed_at = now */
  dismiss(id: number): Promise<void>
  /** dismissed_at = null */
  restore(id: number): Promise<void>
  /** `ask_after` = the day and `asked_at` = null, in one statement: the item is told again when it reopens. */
  watch(id: number, askAfter: ISODate): Promise<void>
  acknowledge(id: number): Promise<void>
  /** Stamps what was told (`announced_at`, `gone_told_at` or `asked_at`) with the database's now. */
  mark(id: number, what: 'announced' | 'goneTold' | 'asked'): Promise<void>
}
