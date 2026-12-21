export const MERITZ_TIME_ZONE = 'Asia/Seoul'

// Korea has kept +09:00 all year since 1988; a test checks it against `Intl` for the sample dates.
const OFFSET_MS = 9 * 3_600_000

const INSTANT = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/
const DATE = /^(\d{4})(\d{2})(\d{2})$/
const TIME = /^(\d{2})(\d{2})(\d{2})(\d{3})?$/

function epoch(y: string, mo: string, d: string, h: string, mi: string, s: string, ms: string): number | null {
  const [year, month, day, hour, minute, second, milli] = [y, mo, d, h, mi, s, ms].map(Number) as [number, number, number, number, number, number, number]
  if (hour > 23 || minute > 59 || second > 59) return null
  const at = Date.UTC(year, month - 1, day, hour, minute, second, milli)
  const back = new Date(at)
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null
  return at - OFFSET_MS
}

/** `YYYY-MM-DD HH:MM:SS` in Meritz's zone as epoch ms; null when the text is not a time. */
export function meritzInstant(text: string): number | null {
  const m = INSTANT.exec(text.trim())
  return m ? epoch(m[1]!, m[2]!, m[3]!, m[4]!, m[5]!, m[6]!, '0') : null
}

/** `YYYYMMDD` and `HHMMSS` or `HHMMSSmmm` in Meritz's zone as epoch ms; a time of `000` or empty, or either part that does not parse, is null. */
export function meritzDateTime(date: string, time: string): number | null {
  const d = DATE.exec(date.trim())
  const t = TIME.exec(time.trim())
  return d && t ? epoch(d[1]!, d[2]!, d[3]!, t[1]!, t[2]!, t[3]!, t[4] ?? '0') : null
}
