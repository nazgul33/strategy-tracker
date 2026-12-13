import { dayInfo, type ISODate } from '@st/calendar'
import { langOf, t } from '@st/telegram/i18n'
import { etTime, todayEt } from '../wire/deps'
import { fetchClose } from './close'
import { coveredTickers, missingRun, NAMED_RUN, type CoveredTicker } from './close-tickers'
import type { DayDeps } from './day'
import { noticeOnce } from './ib-morning-state'
import { notifyDay } from './notify'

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

/** The earliest New York wall time the evening job says a close is missing: the third and last try of the day. */
const EVENING_LINE_FROM = '19:00'

/**
 * The 19:00 line: the tickers left behind whose run of missing closes is at most five trading days (a close day of a closed run, and a ticker
 * whose stored date cannot be read, always), once per day. Adds no log line; the final line for a close that never comes is the morning's.
 */
async function tellMissing(
  deps: DayDeps, left: CoveredTicker[], today: ISODate, latest: (ticker: string) => Promise<ISODate | null>,
): Promise<void> {
  const named: string[] = []
  for (const c of left) {
    try {
      if (!c.live || missingRun(await latest(c.ticker), c.since, today) <= NAMED_RUN) named.push(c.ticker)
    } catch {
      named.push(c.ticker)
    }
  }
  if (named.length === 0 || !noticeOnce(deps.repos, `closes-evening|${today}`, today)) return
  await notifyDay(deps, null, t('closes-missing-evening', langOf(deps.digestLang), { date: today, tickers: named.join(', ') }), 'closes-missing')
}

/**
 * Stores today's close for every ticker of an active or paused run, and of an IB run closed today, that has none for today yet.
 * Refuses to run on a day the market is closed and before 16:30 New York, so a bar of a session that is still open is
 * never stored; only a close dated today is stored. No run lock, no change to any run or order; the one message is the 19:00 line.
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
    const left: CoveredTicker[] = []
    for (const c of (await coveredTickers(deps, 'evening closes')).filter((c) => c.live || c.closeDays.includes(today))) {
      const ticker = c.ticker
      try {
        const have = await latest(ticker)
        if (have !== null && have >= today) continue
        const checked = await fetchClose(deps, ticker, today, today)
        // fetchClose swallows a failed persist, so the stored date is read again
        const storedDate = checked === null ? null : await latest(ticker)
        if (storedDate === null || storedDate < today) {
          behind++
          left.push(c)
          console.error('evening closes stored nothing:', ticker)
        } else {
          stored++
        }
      } catch (e) {
        behind++
        left.push(c)
        console.error('evening closes failed:', ticker, String(e))
      }
    }
    if (left.length > 0 && time >= EVENING_LINE_FROM) await tellMissing(deps, left, today, latest)
  } catch (e) {
    console.error('evening closes failed:', String(e))
  }
  return { stored, behind }
}
