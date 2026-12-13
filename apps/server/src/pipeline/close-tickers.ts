import { isTradingDay, nextTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import { normTicker } from '../domain/ticker'
import { todayEt } from '../wire/deps'
import { utcStampDate } from '../db/utc-stamp'

export type Listed = { ticker: string; status: string; closedOn?: ISODate | null; createdAt?: string }

/** What `coveredTickers` reads: the three strategies' run lists. */
export interface LiveRepos {
  runRepo: { list(): Promise<Listed[]> }
  vrRunRepo: { list(): Promise<Listed[]> }
  ibRunRepo: { list(): Promise<Listed[]> }
}

export interface CoveredTicker {
  ticker: string
  /** some run of it is active */
  active: boolean
  /** some run of it is active or paused */
  live: boolean
  /** the close days of its closed IB runs (`closeDayOf` of each close date), ascending, distinct */
  closeDays: ISODate[]
  /** the New York date of the earliest creation of its live runs; null when none is readable */
  since: ISODate | null
}

/** The trading day a run closed on `closedOn` is valued at: that day when it is a trading day, else the one before. */
export function closeDayOf(closedOn: ISODate): ISODate {
  return isTradingDay(closedOn) ? closedOn : prevTradingDay(closedOn)
}

async function listed(list: () => Promise<Listed[]>, kind: string, label: string, onFailed?: () => void): Promise<Listed[]> {
  try {
    return await list()
  } catch (e) {
    console.error(`${label}: run list failed:`, kind, String(e))
    onFailed?.()
    return []
  }
}

// createdAt is 'YYYY-MM-DD HH:MM:SS' in UTC
function createdOn(createdAt: string | undefined): ISODate | null {
  if (createdAt === undefined) return null
  const at = utcStampDate(createdAt)
  return Number.isNaN(at.getTime()) ? null : todayEt(at)
}

/**
 * The tickers the close jobs read, one entry each in first-seen order (mean reversion, then VR, then IB; a failing list is logged under
 * `label` and counts as empty; `onFailed` is called for each one that failed): those of an active or paused run, and those of a closed IB
 * run with a close date. Closed MR and VR runs are not covered.
 */
export async function coveredTickers(deps: { repos: LiveRepos }, label: string, onFailed?: () => void): Promise<CoveredTicker[]> {
  const mr = await listed(() => deps.repos.runRepo.list(), 'MR', label, onFailed)
  const vr = await listed(() => deps.repos.vrRunRepo.list(), 'VR', label, onFailed)
  const ib = await listed(() => deps.repos.ibRunRepo.list(), 'IB', label, onFailed)
  const out = new Map<string, CoveredTicker>()
  const entry = (raw: string) => {
    const ticker = normTicker(raw)
    let c = out.get(ticker)
    if (!c) out.set(ticker, (c = { ticker, active: false, live: false, closeDays: [], since: null }))
    return c
  }
  for (const [rows, isIb] of [[mr, false], [vr, false], [ib, true]] as const) {
    for (const r of rows) {
      if (r.status === 'active' || r.status === 'paused') {
        const c = entry(r.ticker)
        c.live = true
        if (r.status === 'active') c.active = true
        const on = createdOn(r.createdAt)
        if (on !== null && (c.since === null || on < c.since)) c.since = on
      } else if (isIb && r.status === 'closed' && r.closedOn) {
        const c = entry(r.ticker)
        const day = closeDayOf(r.closedOn)
        if (!c.closeDays.includes(day)) c.closeDays.push(day)
      }
    }
  }
  for (const c of out.values()) c.closeDays.sort()
  return [...out.values()]
}

/** The most `missingRun` counts: only 1 to 5, 6 and 7 or more matter. */
const RUN_CAP = 7

/** A ticker is named in the 19:00 and 07:30 lines while its run of missing closes is at most this many trading days; one more is the final line. */
export const NAMED_RUN = 5

/**
 * How many trading days, counted up to and including `expected`, the ticker has been without a close: 0 when `newest` (its newest stored close)
 * is `expected` or later; else the trading days after `newest`; with no stored close, the trading days from the first one on or after `since`
 * (0 when that is after `expected`); with neither, 1. Stops counting at 7.
 */
export function missingRun(newest: ISODate | null, since: ISODate | null, expected: ISODate): number {
  let day: ISODate
  if (newest !== null) {
    if (newest >= expected) return 0
    day = nextTradingDay(newest)
  } else if (since !== null) {
    day = isTradingDay(since) ? since : nextTradingDay(since)
  } else {
    return 1
  }
  let n = 0
  while (day <= expected && n < RUN_CAP) {
    n++
    day = nextTradingDay(day)
  }
  return n
}

/** The `n` trading days ending at `end` (the day before it when it is not a trading day), ascending. */
export function tradingDaysEnding(end: ISODate, n: number): ISODate[] {
  const days: ISODate[] = []
  let d = isTradingDay(end) ? end : prevTradingDay(end)
  while (days.length < n) {
    days.unshift(d)
    d = prevTradingDay(d)
  }
  return days
}

/**
 * The days of the five trading days ending at `prev` whose close is not in `stored` (the stored dates from the reach on, ascending): for a live
 * ticker `prev` and the days after its oldest stored close (so a new ticker has no hole before its first close); for a ticker held only by closed runs
 * its close days in the window.
 */
export function missingDays(c: CoveredTicker, prev: ISODate, stored: readonly ISODate[]): ISODate[] {
  const window = tradingDaysEnding(prev, 5)
  const have = new Set(stored)
  if (!c.live) return c.closeDays.filter((d) => window.includes(d) && !have.has(d)).sort()
  const oldest = stored.length ? [...stored].sort()[0]! : null
  return window.filter((d) => !have.has(d) && (d === prev || (oldest !== null && d > oldest)))
}
