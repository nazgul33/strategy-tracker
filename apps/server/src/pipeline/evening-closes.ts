import { dayInfo, type ISODate } from '@st/calendar'
import { etTime, todayEt } from '../wire/deps'
import { fetchClose } from './close'
import { coveredTickers } from './close-tickers'
import type { DayDeps } from './day'

export type EveningResult = { stored: number; behind: number } | 'closed' | 'too-early'

/** The earliest New York wall time the job stores anything: later than any close, half days included. */
export const EVENING_FROM = '16:30'

// One instant when a clock is injected; otherwise today first, so a skew across midnight can only make the job too early.
export function nyNow(deps: DayDeps): { at: Date; today: ISODate; time: string } {
  if (deps.now) {
    const at = deps.now()
    return { at, today: todayEt(at), time: etTime(at) }
  }
  const today = deps.today()
  const at = new Date()
  return { at, today, time: etTime(at) }
}

/**
 * Stores today's close for every ticker of an active or paused run, and of an IB run closed today, that has none for today yet.
 * Refuses to run on a day the market is closed and before 16:30 New York, so a bar of a session that is still open is
 * never stored; only a close dated today is stored. Silent: no message, no run lock, no change to any run or order.
 * Never throws; a ticker that could not be stored is logged and counted as behind. `stored` counts the tickers whose
 * close is stored for today after the fetch. The job runs at 17:00, 18:00 and 19:00, so a ticker left behind is tried again.
 */
export async function runEveningCloses(deps: DayDeps): Promise<EveningResult> {
  let stored = 0
  let behind = 0
  try {
    const { today, time } = nyNow(deps)
    if (!dayInfo(today).open) return 'closed'
    if (time < EVENING_FROM) return 'too-early'

    const latest = deps.latestStoredCloseDate
    if (!latest || !deps.persistClose) return { stored, behind }
    for (const { ticker } of (await coveredTickers(deps, 'evening closes')).filter((c) => c.live || c.closeDays.includes(today))) {
      try {
        const have = await latest(ticker)
        if (have !== null && have >= today) continue
        const checked = await fetchClose(deps, ticker, today, today)
        // fetchClose swallows a failed persist, so the stored date is read again
        const storedDate = checked === null ? null : await latest(ticker)
        if (storedDate === null || storedDate < today) {
          behind++
          console.error('evening closes stored nothing:', ticker)
        } else {
          stored++
        }
      } catch (e) {
        behind++
        console.error('evening closes failed:', ticker, String(e))
      }
    }
  } catch (e) {
    console.error('evening closes failed:', String(e))
  }
  return { stored, behind }
}
