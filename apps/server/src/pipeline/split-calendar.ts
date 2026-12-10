import { addDays, type ISODate } from '@st/calendar'
import type { CalendarSplit } from '@st/market-data/split-calendar'
import { normTicker } from '../db/repos-bars'
import type { SplitCalendarRepo } from '../domain/repo-types'
import { isGone } from '../domain/split-calendar'
import { SPLIT_CALENDAR_READ_AT, calendarStale } from '../domain/split-calendar-read'
import { sendWaitingOrders } from '../wire/ib-waiting-send'
import { notifySplitCalendar } from '../wire/split-calendar-notice'
import { notifySplitDecisions } from '../wire/split-decisions-notice'
import type { DayDeps } from './day'
import { todayEt } from '../wire/deps'
import { nyNow } from './evening-closes'

export { SPLIT_CALENDAR_READ_AT, calendarStale }

export interface SplitCalendarDeps {
  fetch: (from: ISODate) => Promise<CalendarSplit[]>
  repo: SplitCalendarRepo
  settings: { getAll(): Promise<Record<string, string>>; set(key: string, value: string): Promise<void> }
  /** The owner's list of tickers the candle job also collects (settings key `barTickers`); a throw counts as an empty list. */
  ownerTickers: () => Promise<string[]>
}

export type SplitCalendarResult = 'off' | 'failed' | { rows: number; announced: number }

/** Calendar days a read looks back, so that an entry which just passed still counts its misses; the first read looks back further. */
const LOOK_BACK_DAYS = 14
const FIRST_LOOK_BACK_DAYS = 180

/**
 * The day a read asks from: the earlier of 14 days before today and 14 days before the New York day of the last complete read (so
 * that the first complete read after an outage covers the hole), never before 180 days back. 180 days back when the table is empty
 * or the read time is missing or not a time; a read time later than now asks 14 days back.
 */
export function fromOf(today: ISODate, readAt: string | undefined, empty: boolean): ISODate {
  const first = addDays(today, -FIRST_LOOK_BACK_DAYS)
  const at = readAt === undefined ? NaN : Date.parse(readAt)
  if (empty || Number.isNaN(at)) return first
  const back = addDays(todayEt(new Date(at)), -LOOK_BACK_DAYS)
  const from = back < addDays(today, -LOOK_BACK_DAYS) ? back : addDays(today, -LOOK_BACK_DAYS)
  return from < first ? first : from
}
/**
 * With at least this many upcoming entries listed by the last answers, an answer that lacks more than half of them is not believed:
 * a list that dropped most of its rows at once is a list that failed, not one that postponed them all. Fewer entries are read as they are.
 */
const MASS_MISS_FROM = 10

/** The tickers of the active IB runs and the ids of their entries that are gone before the read applies its answer; null when it could not be read. */
interface GoneBefore { tickers: string[]; gone: Set<number> }

async function goneBefore(deps: DayDeps, repo: SplitCalendarRepo, from: ISODate): Promise<GoneBefore | null> {
  try {
    const tickers = [...new Set((await deps.repos.ibRunRepo.list()).filter((r) => r.status === 'active').map((r) => normTicker(r.ticker)))]
    if (tickers.length === 0) return { tickers, gone: new Set() }
    return { tickers, gone: new Set((await repo.listForTickers(tickers, from)).filter(isGone).map((r) => r.id)) }
  } catch (e) {
    console.error('[split-calendar] the entries of the IB tickers could not be read before the answer:', String(e))
    return null
  }
}

/**
 * The entries the answer turned gone on a ticker of an active IB run: the orders of the runs a morning skipped for them are sent now
 * (`sendWaitingOrders`, before the notices). Answers the runs sent, by ticker, for the gone message. A failure is logged and the read goes on.
 */
async function sendForGone(deps: DayDeps, repo: SplitCalendarRepo, from: ISODate, before: GoneBefore | null): Promise<Map<string, { id: number; name: string }[]>> {
  const sent = new Map<string, { id: number; name: string }[]>()
  if (before === null || before.tickers.length === 0) return sent
  try {
    const turned = new Set((await repo.listForTickers(before.tickers, from)).filter((r) => isGone(r) && !before.gone.has(r.id)).map((r) => r.ticker))
    if (turned.size === 0) return sent
    const runs = await deps.repos.ibRunRepo.list()
    const senderDeps = {
      repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.digestLang, today: deps.today, now: deps.now,
      fetchPreMarketPrice: deps.fetchPreMarketPrice,
    }
    for (const ticker of turned) {
      const ids = await sendWaitingOrders(senderDeps, ticker, [], 'a calendar read')
      const list = runs.filter((r) => ids.has(r.id)).map((r) => ({ id: r.id, name: r.name }))
      if (list.length > 0) sent.set(normTicker(ticker), list)
    }
  } catch (e) {
    console.error('[split-calendar] sending the orders of the entries gone failed:', String(e))
  }
  return sent
}

/**
 * Reads Nasdaq's split list from `fromOf` (14 calendar days back, further back to the last complete read; 180 while the table is empty), counted from New York's date, applies the
 * complete answer, stores the read time, sends the orders of the IB runs an entry that turned gone had held back (`sendForGone`) and then tells the owner of the entries that are new on a tracked ticker or gone
 * (`notifySplitCalendar`) and of the decisions it opened (`notifySplitDecisions`). An answer that is not complete throws in the fetch and
 * changes nothing; so does one that lacks most of the upcoming entries (`MASS_MISS_FROM`): it is `failed`, logged with the two counts, and
 * no read time is stored. A read that failed still tells the entries a failed broadcast left untold (`notifySplitCalendar`, stored rows only, no request). It holds no run lock (the sender takes each run's own), and two reads of one answer are one. Never throws; the crons call it three times a day, and the IB start-up pass (`runIbStartupPass`) calls it first when the stored read time is behind the latest slot passed.
 */
export async function runSplitCalendar(deps: DayDeps): Promise<SplitCalendarResult> {
  const calendar = deps.splitCalendar
  if (!calendar) return 'off'
  let today: ISODate | null = null
  try {
    const now = nyNow(deps)
    const { at } = now
    today = now.today
    const from = fromOf(today, (await calendar.settings.getAll())[SPLIT_CALENDAR_READ_AT], await calendar.repo.isEmpty())
    const rows = await calendar.fetch(from)
    const upcoming = await calendar.repo.listedKeys('nasdaq', today)
    const answered = new Set(rows.map((r) => `${normTicker(r.symbol)}|${r.effectiveOn}`))
    const lacking = upcoming.filter((k) => !answered.has(`${k.ticker}|${k.effectiveOn}`)).length
    if (upcoming.length >= MASS_MISS_FROM && lacking * 2 > upcoming.length) {
      console.error(`[split-calendar] read refused: the answer lacks ${lacking} of the ${upcoming.length} upcoming entries the last answers listed; nothing applied`)
      return await failedRead(deps, today)
    }
    const before = await goneBefore(deps, calendar.repo, from)
    await calendar.repo.applyAnswer('nasdaq', from, rows)
    try {
      await calendar.settings.set(SPLIT_CALENDAR_READ_AT, at.toISOString())
    } catch (e) {
      console.error('[split-calendar] the read time could not be stored:', String(e))
    }
    const sent = await sendForGone(deps, calendar.repo, from, before)
    const announced = await notifySplitCalendar(deps, today, sent)
    await notifySplitDecisions(deps)
    return { rows: rows.length, announced }
  } catch (e) {
    console.error('[split-calendar] read failed:', String(e))
    return await failedRead(deps, today)
  }
}

// A read that failed still tells the entries that a failed broadcast left untold: the notice reads stored rows only and costs no request.
async function failedRead(deps: DayDeps, today: ISODate | null): Promise<'failed'> {
  if (today !== null) await notifySplitCalendar(deps, today)
  return 'failed'
}
