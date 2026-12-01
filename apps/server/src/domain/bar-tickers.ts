export const BAR_TICKERS_MAX = 20

const TICKER = /^[A-Z0-9.-]{1,10}$/

/**
 * What the owner's list of extra tickers for price candles is: a string whose tickers are separated by commas, spaces or line
 * breaks in any mix (an array of strings is joined first), each one trimmed and upper-cased, 1 to 10 characters of `A-Z`, `0-9`,
 * `.` and `-`; a duplicate is dropped keeping the first; more than 20 is not a list. An empty or all-separator string is `[]`.
 * Null for anything else. The settings value `barTickers` is this list joined by a comma.
 */
export function parseBarTickers(raw: unknown): string[] | null {
  const text = Array.isArray(raw) ? (raw.every((x) => typeof x === 'string') ? raw.join(',') : null) : raw
  if (typeof text !== 'string') return null
  const out: string[] = []
  for (const part of text.split(/[\s,]+/)) {
    const ticker = part.toUpperCase()
    if (ticker === '') continue
    if (!TICKER.test(ticker)) return null
    if (!out.includes(ticker)) out.push(ticker)
  }
  return out.length > BAR_TICKERS_MAX ? null : out
}
