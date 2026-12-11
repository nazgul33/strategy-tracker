import type { ISODate } from './domain'

/** True for a real calendar date written `YYYY-MM-DD`: the shape is exact and the day does not roll over (2026-02-30 is not one). */
export function isIsoDate(v: unknown): v is ISODate {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const t = Date.parse(`${v}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v
}
