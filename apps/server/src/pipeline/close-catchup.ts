import { prevTradingDay, type ISODate } from '@st/calendar'
import { fetchClose } from './close'
import { coveredTickers, missingDays, tradingDaysEnding, type LiveRepos } from './close-tickers'
import type { DayDeps } from './day'

export type { LiveRepos }

/** The distinct tickers of the active or paused runs of every strategy, mean reversion first, then VR, then IB; a failing list is logged under `label`. */
export async function liveTickers(deps: { repos: LiveRepos }, label: string): Promise<string[]> {
  return (await coveredTickers(deps, label)).filter((c) => c.live).map((c) => c.ticker)
}

/**
 * Reads the last close of every covered ticker that needs one: a ticker held only by paused runs and one with a closed IB run's close day of
 * the previous trading day (the re-check), and one with a day missing in the last five trading days. Silent: no message, no run lock, no
 * change to any run or order. Never throws; a failing ticker is logged and the next one is tried; one request per ticker.
 */
export async function catchUpCloses(deps: DayDeps, today: ISODate): Promise<void> {
  const storedDates = deps.storedCloseDates
  if (!storedDates || !deps.persistClose) return
  try {
    const prev = prevTradingDay(today)
    const from = tradingDaysEnding(prev, 10)[0]!
    for (const c of await coveredTickers(deps, 'close catch-up')) {
      try {
        const stored = await storedDates(c.ticker, from)
        const wanted = (!c.active && c.live) || c.closeDays.includes(prev) || missingDays(c, prev, stored).length > 0
        if (!wanted) continue
        if ((await fetchClose(deps, c.ticker, today)) === null) console.error('close catch-up stored nothing:', c.ticker)
      } catch (e) {
        console.error('close catch-up failed:', c.ticker, String(e))
      }
    }
  } catch (e) {
    console.error('close catch-up failed:', String(e))
  }
}
