import { prevTradingDay, type ISODate } from '@st/calendar'
import { langOf, t } from '@st/telegram/i18n'
import { fetchClose } from './close'
import { coveredTickers, missingDays, missingRun, NAMED_RUN, tradingDaysEnding, type CoveredTicker, type LiveRepos } from './close-tickers'
import type { DayDeps } from './day'
import { noticeOnce } from './ib-morning-state'
import { notifyDay } from './notify'

export type { LiveRepos }

/** The distinct tickers of the active or paused runs of every strategy, mean reversion first, then VR, then IB; a failing list is logged under `label` and reported to `onFailed`. */
export async function liveTickers(deps: { repos: LiveRepos }, label: string, onFailed?: () => void): Promise<string[]> {
  return (await coveredTickers(deps, label, onFailed)).filter((c) => c.live).map((c) => c.ticker)
}

/** Whether some run of any strategy is active or paused; a failing list counts as empty (logged), so with every list failing the outside calendar is not asked: nothing else in the morning can read the runs then. The outside calendar is asked only while this is true. */
export async function anyLiveRun(deps: { repos: LiveRepos }): Promise<boolean> {
  return (await liveTickers(deps, 'cross-check')).length > 0
}

interface Missing { ticker: string; days: ISODate[] }
interface GaveUp { key: string; text: string }

// What the line says about a covered ticker after its fetch: its missing days (the line), or the final line when its run of them is exactly six.
// A ticker whose newest stored close cannot be read is neither; the read is not logged again (the caller logged the stored-date failures).
async function judged(deps: DayDeps, c: CoveredTicker, prev: ISODate, stored: ISODate[]): Promise<{ missing?: Missing; gaveUp?: GaveUp }> {
  const all = missingDays(c, prev, stored)
  if (all.length === 0) return {}
  if (!c.live) return { missing: { ticker: c.ticker, days: all } }
  let newest = stored.filter((d) => d <= prev).sort().at(-1) ?? null
  if (newest === null && deps.latestStoredCloseDate) {
    try {
      newest = await deps.latestStoredCloseDate(c.ticker)
    } catch {
      return {}
    }
  }
  // the line names the current gap only: a hole before the newest stored close is retried quietly
  const days = newest === null ? all : all.filter((d) => d > newest!)
  if (days.length === 0) return {}
  const run = missingRun(newest, c.since, prev)
  if (run <= NAMED_RUN) return { missing: { ticker: c.ticker, days } }
  if (run > NAMED_RUN + 1) return {}
  const since = newest ?? c.since
  if (since === null) return {}
  const code = newest === null ? 'closes-gave-up-new' : 'closes-gave-up'
  return { gaveUp: { key: `closes-gave-up|${c.ticker}|${since}`, text: t(code, langOf(deps.digestLang), { ticker: c.ticker, date: since }) } }
}

/**
 * Reads the last close of every covered ticker that needs one: a ticker held only by paused runs and one with a closed IB run's close day of
 * the previous trading day (the re-check), and one with a day missing in the last five trading days. No run lock, no change to any run or
 * order; the only messages are the 07:30 line (one, naming the tickers still missing a close, each with its current gap) and one final line
 * for a ticker whose run of missing closes is exactly six trading days. Never throws; a failing ticker is logged and the next one is tried;
 * one request per ticker.
 */
export async function catchUpCloses(deps: DayDeps, today: ISODate): Promise<void> {
  const storedDates = deps.storedCloseDates
  if (!storedDates || !deps.persistClose) return
  try {
    const prev = prevTradingDay(today)
    const from = tradingDaysEnding(prev, 10)[0]!
    const named: Missing[] = []
    const gaveUp: GaveUp[] = []
    for (const c of await coveredTickers(deps, 'close catch-up')) {
      try {
        const stored = await storedDates(c.ticker, from)
        const wanted = (!c.active && c.live) || c.closeDays.includes(prev) || missingDays(c, prev, stored).length > 0
        if (!wanted) continue
        if ((await fetchClose(deps, c.ticker, today)) === null) console.error('close catch-up stored nothing:', c.ticker)
        const seen = await judged(deps, c, prev, await storedDates(c.ticker, from))
        if (seen.missing) named.push(seen.missing)
        if (seen.gaveUp) gaveUp.push(seen.gaveUp)
      } catch (e) {
        console.error('close catch-up failed:', c.ticker, String(e))
      }
    }
    // the list line and the final lines share this try: broadcastNotice never rejects (apps/server/src/wire/broadcast.ts)
    if (named.length > 0) {
      const list = named.map((m) => `${m.ticker} ${m.days.join(', ')}`).join('; ')
      await notifyDay(deps, null, t('closes-missing-morning', langOf(deps.digestLang), { list }), 'closes-missing')
    }
    for (const g of gaveUp) if (noticeOnce(deps.repos, g.key)) await notifyDay(deps, null, g.text, 'closes-gave-up')
  } catch (e) {
    console.error('close catch-up failed:', String(e))
  }
}
