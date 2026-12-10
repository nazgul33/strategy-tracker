import { nextTradingDay, type ISODate } from '@st/calendar'
import { epochToEtDate } from '@st/market-data/intraday'
import type { CalendarFactor } from '../market/price-bar-terms'
import { rangeStart } from '../market/price-bars'

/**
 * A calendar entry the ticker's mark could not have looked for: first seen after the mark, and dated early enough that a `5d` answer of the
 * day it was first seen no longer compares it (on or before the trading day after that answer's start: an entry dated on an answer's first
 * day compares nothing, and one extra `60d` is the cheaper error).
 */
export function listedLate(entry: CalendarFactor, markAtMs: number): boolean {
  const seen = entry.firstSeenAtMs
  if (seen === undefined || seen <= markAtMs) return false
  return entry.effectiveOn <= nextTradingDay(rangeStart('5d', epochToEtDate(Math.floor(seen / 1000)) as ISODate))
}

/**
 * Decision 5 of the collector guards: when a marked ticker with stored candles has a calendar entry that was listed late, `unmark` is
 * called and true answered, so that the ticker asks `60d` as a gap does. A calendar that throws is logged and the step skipped.
 */
export async function unmarkForLateEntry(
  ticker: string,
  markAtMs: number,
  today: ISODate,
  calendarFactors: (ticker: string, today: ISODate) => Promise<CalendarFactor[]>,
  unmark: () => Promise<void>,
): Promise<boolean> {
  let late: CalendarFactor | undefined
  try {
    late = (await calendarFactors(ticker, today)).find((e) => listedLate(e, markAtMs))
  } catch (e) {
    console.error('[price-bars] late calendar entries not read:', ticker, String(e))
    return false
  }
  if (!late) return false
  console.error(`[price-bars] a split the calendar listed late asks for 60d: ${ticker} ${late.effectiveOn} ${late.numerator}-for-${late.denominator}`)
  await unmark()
  return true
}
