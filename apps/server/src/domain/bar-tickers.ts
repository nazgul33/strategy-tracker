import { addDays, type ISODate } from '@st/calendar'
import type { PriceBarRepo } from './repo-types'

const BAR_TICKERS_MAX = 20

const TICKER = /^[A-Za-z0-9.-]{1,10}$/

/**
 * What the owner's list of extra tickers for price candles is: a string whose tickers are separated by commas, spaces or line
 * breaks in any mix (an array of strings is joined first), each one trimmed and upper-cased, 1 to 10 ASCII characters of `A-Z`,
 * `0-9`, `.` and `-` (checked before upper-casing); a duplicate is dropped keeping the first; more than 20 is not a list. An
 * empty or all-separator string is `[]`. Null for anything else. The settings value `barTickers` is this list joined by a comma.
 */
export function parseBarTickers(raw: unknown): string[] | null {
  const text = Array.isArray(raw) ? (raw.every((x) => typeof x === 'string') ? raw.join(',') : null) : raw
  if (typeof text !== 'string') return null
  const out: string[] = []
  for (const part of text.split(/[\s,]+/)) {
    if (part === '') continue
    // checked before upper-casing, which turns some letters outside ASCII into ASCII ones ("ß" into "SS")
    if (!TICKER.test(part)) return null
    const ticker = part.toUpperCase()
    if (!out.includes(ticker)) out.push(ticker)
  }
  return out.length > BAR_TICKERS_MAX ? null : out
}

/** The owner's list as the job and the status route read it from the settings on every call: a stored value that is not a list is logged and counts as none. */
export async function ownerBarTickers(settings: { getAll(): Promise<Record<string, string>> }): Promise<string[]> {
  const raw = (await settings.getAll()).barTickers
  if (raw === undefined) return []
  const list = parseBarTickers(raw)
  if (list === null) console.error('[price-bars] the stored list of extra tickers is not usable, so none is collected:', JSON.stringify(raw))
  return list ?? []
}

/** How many New York days a ticker is collected for after a simulation last used it (the day itself counts as the first). */
export const SIM_COLLECT_DAYS = 60

/** The tickers a sim used less than 60 days before `today`: the job, the status route and the split calendar read it on every call. */
export function simBarTickers(repo: { tickers: Pick<PriceBarRepo['tickers'], 'simTickers'> }, today: ISODate): Promise<string[]> {
  return repo.tickers.simTickers(addDays(today, -(SIM_COLLECT_DAYS - 1)))
}
