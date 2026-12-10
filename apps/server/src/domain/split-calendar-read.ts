/** The settings key that holds the ISO instant of the last complete read of the split calendar. */
export const SPLIT_CALENDAR_READ_AT = 'splitCalendarReadAt'

const STALE_AFTER_MS = 2 * 24 * 3600 * 1000

/** True when the last complete read is more than two days old, is later than now or there was none (a value that is not a time counts as none). */
export function calendarStale(readAt: string | undefined, now: Date): boolean {
  const at = readAt === undefined ? NaN : Date.parse(readAt)
  const age = now.getTime() - at
  return Number.isNaN(at) || age < 0 || age > STALE_AFTER_MS
}

/** The time of the last complete read as an ISO instant (null for none or a value that is not a time) and whether the calendar is stale. */
export function calendarRead(settings: Record<string, string>, now: Date): { readAt: string | null; stale: boolean } {
  const raw = settings[SPLIT_CALENDAR_READ_AT]
  const at = raw === undefined ? NaN : Date.parse(raw)
  return { readAt: Number.isNaN(at) ? null : new Date(at).toISOString(), stale: calendarStale(raw, now) }
}
