import { addDays, type ISODate } from '@st/calendar'
import type { CalendarSplit } from '@st/market-data/split-calendar'
import { normTicker } from '../db/repos-bars'
import type { SplitCalendarRepo } from '../domain/repo-types'
import { isGone } from '../domain/split-calendar'
import { SPLIT_CALENDAR_READ_AT, calendarStale } from '../domain/split-calendar-read'
import { MASS_MISS_FROM, judgeRead, readRefusal } from '../domain/split-calendar-refusal'
import { pauseDepsOf } from '../domain/split-pause-types'
import { openSplitEvents } from '../wire/split-events'
import { sendWaitingOrders } from '../wire/ib-waiting-send'
import { notifySplitCalendar } from '../wire/split-calendar-notice'
import { notifySplitDecisions } from '../wire/split-decisions-notice'
import type { DayDeps } from './day'
import { todayEt } from '../wire/deps'
import { nyNow } from './evening-closes'
import { applied, newToken, refused } from './split-calendar-refusal'

export { MASS_MISS_FROM, SPLIT_CALENDAR_READ_AT, calendarStale }

export interface SplitCalendarDeps {
  fetch: (from: ISODate) => Promise<CalendarSplit[]>
  repo: SplitCalendarRepo
  settings: { getAll(): Promise<Record<string, string>>; set(key: string, value: string): Promise<void> }
  /** The owner's list of tickers the candle job also collects (settings key `barTickers`); a throw counts as an empty list. */
  ownerTickers: () => Promise<string[]>
}

export type SplitCalendarResult = 'off' | 'failed' | 'refused' | { rows: number; announced: number }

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
      fetchPriceOfToday: deps.fetchPriceOfToday,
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

/** A call that started this long ago and has not finished is not waited for. */
const STUCK_AFTER_MS = 30 * 60 * 1000

interface Slot { startedAt: number | null; started: Promise<void>; done: Promise<void> }
let tail: Slot | null = null

// Waits for the call before to finish; when it started more than STUCK_AFTER_MS ago and is still going, logs one line and stops waiting.
// A call before that has not started yet is waited for until it starts (or ends); its start is then timed as any other, so that
// every waiting call takes over from a hung one, however deep it is queued.
async function waitFor(before: Slot): Promise<void> {
  if (before.startedAt === null && (await Promise.race([before.done.then(() => true), before.started.then(() => false)]))) return
  if (before.startedAt === null) return
  const remaining = STUCK_AFTER_MS - (Date.now() - before.startedAt)
  if (remaining > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stuck = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), remaining) })
    const finished = await Promise.race([before.done.then(() => true), stuck])
    clearTimeout(timer)
    if (finished) return
  }
  console.error(`[split-calendar] a read from ${new Date(before.startedAt).toISOString()} never finished; not waiting for it`)
}

/**
 * Runs `job` when the call before it has finished, so that reads and the owner's answers never interleave. A call that started more
 * than 30 minutes ago and has not finished is not waited for: one error line, and the job runs now (every waiting call times the one before it,
 * from the moment that one starts, so a hung call frees the whole queue). Each call ends its own slot only,
 * so a stuck call that finishes late never frees a newer one.
 */
export function inQueue<T>(job: () => Promise<T>): Promise<T> {
  const before = tail
  let release: () => void = () => {}
  let start: () => void = () => {}
  const slot: Slot = {
    startedAt: null, started: new Promise<void>((resolve) => { start = resolve }), done: new Promise<void>((resolve) => { release = resolve }),
  }
  tail = slot
  return (async () => {
    try {
      if (before !== null) await waitFor(before)
      slot.startedAt = Date.now()
      start()
      return await job()
    } finally {
      release()
      if (tail === slot) tail = null
    }
  })()
}

/**
 * One read, not queued (`runSplitCalendar` and the owner's answer queue it): reads Nasdaq's split list from `fromOf` (14 calendar days back, further back to the last complete read; 180 while the table is empty), counted
 * from New York's date, and judges it (`judgeRead`, with the stored refusal). A refused answer (the state, a held key lacking or most of the upcoming entries lacking) stores nothing but the state
 * (`refused`), logs one line with the counts and is `refused`; an applied one is applied in full, its read time stored, the state ended or
 * accepted dealt with (`applied`; `pressed`: the owner's press waits for its reply, so no applied message is sent). After every read, whatever became of it, the runs of all three strategies are paused or released by what is stored (`openSplitEvents`).
 * Then, for an applied one, the orders of the IB runs an entry that turned gone had held back are sent
 * (`sendForGone`) and the owner told of the entries that are new on a tracked ticker or gone (`notifySplitCalendar`) and of the decisions it opened (`notifySplitDecisions`).
 * An answer that is not complete throws in the fetch and changes nothing: `failed`. A read that failed or was refused still tells the entries a failed broadcast
 * left untold (`notifySplitCalendar`, stored rows only, no request). `lacked`: the listed upcoming entries an applied answer lacked (0 when refused or failed).
 * It holds no run lock itself (`openSplitEvents` and the sender take each run's own), and two reads of one answer are one. Never throws.
 */
export async function readCalendar(deps: DayDeps, pressed: boolean): Promise<{ result: SplitCalendarResult; lacked: number }> {
  const calendar = deps.splitCalendar
  if (!calendar) return { result: 'off', lacked: 0 }
  let today: ISODate | null = null
  try {
    const now = nyNow(deps)
    const { at } = now
    today = now.today
    const settings = await calendar.settings.getAll()
    const from = fromOf(today, settings[SPLIT_CALENDAR_READ_AT], await calendar.repo.isEmpty())
    const rows = await calendar.fetch(from)
    const listed = await calendar.repo.listedKeys('nasdaq', today)
    const answered = new Set(rows.map((r) => `${normTicker(r.symbol)}|${r.effectiveOn}`))
    const judged = judgeRead({ state: readRefusal(settings), listed, answered, now: at, token: newToken })
    if (judged.kind === 'refuse') {
      await refused(deps, judged.state, today)
      await openSplitEvents(pauseDepsOf(deps))
      console.error(`[split-calendar] read refused: the answer lacks ${judged.lacking} of the ${judged.listed} upcoming entries the last answers listed (held: ${judged.state.missing}); nothing applied, waiting for the owner`)
      await notifySplitCalendar(deps, today)
      await notifySplitDecisions(deps)
      return { result: 'refused', lacked: 0 }
    }
    const before = await goneBefore(deps, calendar.repo, from)
    await calendar.repo.applyAnswer('nasdaq', from, rows)
    try {
      await calendar.settings.set(SPLIT_CALENDAR_READ_AT, at.toISOString())
    } catch (e) {
      console.error('[split-calendar] the read time could not be stored:', String(e))
    }
    await applied(deps, judged, pressed)
    // Before the orders: a run the answer stops is paused by then, and gets none.
    await openSplitEvents(pauseDepsOf(deps))
    const sent = await sendForGone(deps, calendar.repo, from, before)
    const announced = await notifySplitCalendar(deps, today, sent)
    await notifySplitDecisions(deps)
    return { result: { rows: rows.length, announced }, lacked: listed.filter((k) => !answered.has(`${k.ticker}|${k.effectiveOn}`)).length }
  } catch (e) {
    console.error('[split-calendar] read failed:', String(e))
    if (today !== null) {
      await openSplitEvents(pauseDepsOf(deps))
      await notifySplitCalendar(deps, today)
    }
    return { result: 'failed', lacked: 0 }
  }
}

/** One read in the queue: the crons call it three times a day, and the IB start-up pass (`runIbStartupPass`) calls it first when the stored read time is behind the latest slot passed. Never throws. */
export const runSplitCalendar = (deps: DayDeps): Promise<SplitCalendarResult> => inQueue(async () => (await readCalendar(deps, false)).result)
