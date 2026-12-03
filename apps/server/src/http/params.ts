// A route id is a canonical positive decimal: no sign, no leading zero, no hex or exponent form.
export function parseId(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) ? id : null
}

export const MAX_PAGE = 100
export const DEFAULT_PAGE = 10
export const INT32_MAX = 2_147_483_647

/** A whole number in [min, max] from a query value; `fallback` when absent, null when malformed or out of range. */
export function wholeIn(v: string | undefined, fallback: number, min: number, max: number): number | null {
  if (v === undefined) return fallback
  if (!/^\d+$/.test(v)) return null
  const n = Number(v)
  return n >= min && n <= max ? n : null
}
