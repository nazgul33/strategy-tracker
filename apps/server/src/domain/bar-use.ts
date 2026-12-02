import { addDays, type ISODate } from '@st/calendar'
import { normTicker } from '../db/repos-bars'
import { loadIbSummaries, type IbViewDeps } from './ib/runs'
import { nyNowOf } from './ib/order-day'
import { parseBarTickers } from './bar-tickers'
import type { DayRepoSurface } from './repo-types'

/** What `tickersInUse` reads; the pipeline's `DayDeps` is assignable to it. */
export interface BarUseDeps {
  today: () => ISODate
  now?: () => Date
  repos: IbViewDeps['repos'] & Pick<DayRepoSurface, 'runRepo' | 'vrRunRepo' | 'ibRunRepo'>
  priceBars?: { settings: { getAll(): Promise<Record<string, string>> } }
}

/** A ticker idle this many days is told it will be removed. */
export const TELL_AFTER_DAYS = 53
/** The telling is at least this many days before the removal. */
export const TELL_AHEAD_DAYS = 7
/** A ticker is removed only when idle this many days. */
export const REMOVE_AFTER_DAYS = 60

/** What the repository keeps of a ticker's use: the day a simulation last used it, the day a run or the owner's list last did, the day the owner was told. */
export interface BarUse { simUsedOn: ISODate | null; usedOn: ISODate | null; removalToldOn: ISODate | null }

export type BarUseStep =
  | { do: 'in-use' } | { do: 'start' } | { do: 'wait' }
  | { do: 'tell'; lastUse: ISODate; removeOn: ISODate } | { do: 'remove'; lastUse: ISODate }

const later = (a: ISODate, b: ISODate): ISODate => (a >= b ? a : b)

const lastUseOf = (row: BarUse): ISODate | null =>
  row.simUsedOn !== null && row.usedOn !== null ? later(row.simUsedOn, row.usedOn) : (row.simUsedOn ?? row.usedOn)

/** The day a told row is removed: the later of last use + 60 and removalToldOn + 7; null for a row that is not told. */
export function removeOn(row: BarUse): ISODate | null {
  if (row.removalToldOn === null) return null
  const told = addDays(row.removalToldOn, TELL_AHEAD_DAYS)
  const lastUse = lastUseOf(row)
  return lastUse === null ? told : later(addDays(lastUse, REMOVE_AFTER_DAYS), told)
}

/** What the daily check does with one ticker's row: a ticker in use is stamped, one never stamped starts its count, an idle one is told and, once told, removed. */
export function barUseStep(row: BarUse, inUse: boolean, today: ISODate): BarUseStep {
  if (inUse) return { do: 'in-use' }
  const lastUse = lastUseOf(row)
  if (lastUse === null) return { do: 'start' }
  if (row.removalToldOn !== null) return removeOn(row)! <= today ? { do: 'remove', lastUse } : { do: 'wait' }
  if (addDays(lastUse, TELL_AFTER_DAYS) > today) return { do: 'wait' }
  return { do: 'tell', lastUse, removeOn: later(addDays(lastUse, REMOVE_AFTER_DAYS), addDays(today, TELL_AHEAD_DAYS)) }
}

/**
 * The tickers in use today, trimmed and upper-case (`normTicker`, as the job and the repository write them): those of the active and paused runs of the three strategies, the owner's list (`barTickers`)
 * and those of an IB run of any status with days to settle or waiting screenshot rows. Throws when a run list, the IB summaries or
 * the settings cannot be read or the stored list is not a list: the caller must tell "cannot be read" from "none", because an
 * unread list would let a ticker in use look idle.
 */
export async function tickersInUse(deps: BarUseDeps): Promise<Set<string>> {
  const priceBars = deps.priceBars
  if (!priceBars) throw new Error('the candle job is not wired')
  const live = (rows: { ticker: string; status: string }[]) => rows.filter((r) => r.status === 'active' || r.status === 'paused').map((r) => r.ticker)
  const out = new Set<string>()
  for (const ticker of [
    ...live(await deps.repos.runRepo.list()), ...live(await deps.repos.vrRunRepo.list()), ...live(await deps.repos.ibRunRepo.list()),
  ]) out.add(normTicker(ticker))
  const raw = (await priceBars.settings.getAll()).barTickers
  if (raw !== undefined) {
    const list = parseBarTickers(raw)
    if (list === null) throw new Error(`the stored list of extra tickers is not usable: ${JSON.stringify(raw)}`)
    for (const ticker of list) out.add(ticker)
  }
  for (const s of await loadIbSummaries({ repos: deps.repos, now: nyNowOf(deps) })) {
    if (s.pendingCount > 0 || s.waitingCount > 0) out.add(normTicker(s.ticker))
  }
  return out
}
