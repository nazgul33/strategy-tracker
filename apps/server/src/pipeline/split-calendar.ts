import { addDays, type ISODate } from '@st/calendar'
import type { CalendarSplit } from '@st/market-data/split-calendar'
import type { SplitCalendarRepo } from '../domain/repo-types'
import { SPLIT_CALENDAR_READ_AT, calendarStale } from '../domain/split-calendar-read'
import { notifySplitCalendar } from '../wire/split-calendar-notice'
import { notifySplitDecisions } from '../wire/split-decisions-notice'
import type { DayDeps } from './day'
import { nyNow } from './evening-closes'

export { SPLIT_CALENDAR_READ_AT, calendarStale }


export interface SplitCalendarDeps {
  fetch: (from: ISODate) => Promise<CalendarSplit[]>
  repo: SplitCalendarRepo
  settings: { getAll(): Promise<Record<string, string>>; set(key: string, value: string): Promise<void> }
  /** The owner's list of tickers the candle job also collects (settings key `barTickers`); a throw counts as an empty list. */
  ownerTickers: () => Promise<string[]>
}

export type SplitCalendarResult = 'off' | 'failed' | { rows: number; announced: number }

/** Calendar days a read looks back, so that an entry which just passed still counts its misses; the first read looks back further. */
const LOOK_BACK_DAYS = 14
const FIRST_LOOK_BACK_DAYS = 180

/**
 * Reads Nasdaq's split list from 14 calendar days back (180 while the table is empty), counted from New York's date, applies the
 * complete answer, stores the read time and then tells the owner of the entries that are new on a tracked ticker or gone
 * (`notifySplitCalendar`) and of the decisions it opened (`notifySplitDecisions`). An answer that is not complete throws in the fetch and changes nothing. No run lock: it changes no run or
 * order, and two reads of one answer are one. Never throws; the crons call it three times a day, nothing runs at start-up.
 */
export async function runSplitCalendar(deps: DayDeps): Promise<SplitCalendarResult> {
  const calendar = deps.splitCalendar
  if (!calendar) return 'off'
  try {
    const { at, today } = nyNow(deps)
    const from = addDays(today, -((await calendar.repo.isEmpty()) ? FIRST_LOOK_BACK_DAYS : LOOK_BACK_DAYS))
    const rows = await calendar.fetch(from)
    await calendar.repo.applyAnswer('nasdaq', from, rows)
    try {
      await calendar.settings.set(SPLIT_CALENDAR_READ_AT, at.toISOString())
    } catch (e) {
      console.error('[split-calendar] the read time could not be stored:', String(e))
    }
    const announced = await notifySplitCalendar(deps, today)
    await notifySplitDecisions(deps)
    return { rows: rows.length, announced }
  } catch (e) {
    console.error('[split-calendar] read failed:', String(e))
    return 'failed'
  }
}
