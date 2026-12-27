import type { ISODate } from '@st/core'
import type { IbSeen } from '@st/strategies/infinite-buying'
import { renderIbTakeProfit, renderIbTakeProfitWithdrawn, type IbTakeProfitSeenBy, type IbTakeProfitView } from '@st/telegram/ib'
import { langOf } from '@st/telegram/i18n'
import { assumption, isSettled, type IbAssumption } from '../domain/ib/assumed'
import { closeBefore } from '../domain/ib/candle-check'
import { dayPrices, judgeDay } from '../domain/ib/day-judgement'
import { loadIbParts, type IbLoadRepos, type IbParts } from '../domain/ib/load'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { closedOnOf } from '../domain/ib/closed'
import { withRunLock } from '../domain/run-lock'
import { priceSplitsOf } from '../domain/ib/splits'
import type { DayDeps } from '../pipeline/day'
import { broadcastNotice } from './broadcast'

const TAKE_PROFIT = 'take-profit'

type Told = Pick<IbTakeProfitView, 'price' | 'shares'> & IbTakeProfitSeenBy

/** A withdrawn line, the day whose mark it took back and the price that mark held. */
type Line = { date: ISODate; text: string; price: bigint | null }

/** Where the price was seen as the line words it; null for the day's high alone when no high is stored (nothing then says where). */
function seenOf(seen: IbSeen, high: bigint | null): IbTakeProfitView['seen'] | null {
  if (seen.by === 'candle') return { by: 'candle', at: new Date(seen.startAt * 1000).toISOString(), session: seen.session }
  return high === null ? null : { by: 'day-high', high }
}

/**
 * The take-profit of `today` as the books assume it: the early day (before its close is counted) when its sale counts, or the take-profit
 * row of an assumed day with its close stored when it is filled and says where its price was seen. A row filled by the close alone (no
 * stored high, no candle) says nothing of where: the next morning's message explains it as before. A `misfit` early day is told with its own
 * line (nothing is assumed). A `booked` early day, a flagged day and a row that is not filled are not told.
 */
function assumedTold(a: IbAssumption, today: ISODate): Told | null {
  const early = a.early.find((e) => e.date === today)
  if (early !== undefined) {
    if (early.why === 'booked' || early.order.price === null) return null
    const seen = seenOf(early.seen, null)
    if (seen === null) return null
    const { price, shares } = early.order
    if (early.why === 'misfit') return seen.by === 'candle' ? { price, shares, seen, kind: 'misfit' } : null
    return { price, shares, seen, kind: 'assumed' }
  }
  const day = a.days.find((d) => d.date === today)
  if (day === undefined || day.flag !== null) return null
  const row = day.rows.find((r) => r.order.kind === TAKE_PROFIT && r.outcome === 'filled' && r.seen !== null)
  if (row === undefined || row.seen === null || row.order.price === null) return null
  const seen = seenOf(row.seen, day.high)
  return seen === null ? null : { price: row.order.price, shares: row.order.shares, seen, kind: 'assumed' }
}

/**
 * The take-profit of `today` when the day is settled by the owner (a mark, or a booked fill that is not a take-profit) and the stored prices
 * show its price reached after all. Nothing when the run does not assume that day at all (before `assumeFrom`, or never), when a take-profit
 * fill is booked for the day, or when the day's orders cannot be read or were sent for a cycle that has ended.
 */
async function settledTold(parts: IbParts, repos: IbLoadRepos, today: ISODate): Promise<Told | null> {
  const { run } = parts
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined || run.assumeFrom === null || today < run.assumeFrom || !isSettled(parts, today)) return null
  if (parts.fills.some((f) => f.orderKind === TAKE_PROFIT && f.filledOn === today)) return null
  const sent = parts.sent.find((s) => s.tradeDate === today)
  // A newest row that cannot be read gives `judgeDay` no judgement; a row of an earlier cycle it would judge, so that one is left out here.
  if (sent === undefined || (sent.cycleSeq !== null && sent.cycleSeq < cycle.seq)) return null
  const priceSplits = priceSplitsOf(parts.priceSplits, parts.corrections, closedOnOf(parts.run))
  const stored = parts.closes.find((c) => c.date === today)
  // `loadIbParts` reads no candle of a day that has a settle mark (nothing is judged for it) unless it is the order day: read today's once.
  const marked = parts.settled.some((d) => d.tradeDate === today)
  const bars = marked && today !== parts.assumeBefore ? await repos.priceBarRepo.barsOn(parts.run.ticker, [today]) : parts.bars
  const { judgement } = judgeDay({ date: today, rows: sent.rows, bars, stored, priceSplits, ticker: run.ticker, before: closeBefore(parts.closes, today) })
  if (judgement === null || judgement.outcome !== 'filled' || judgement.seen === null || judgement.order.price === null) return null
  const seen = seenOf(judgement.seen, dayPrices(today, stored, priceSplits).high)
  return seen === null ? null : { price: judgement.order.price, shares: judgement.order.shares, seen, kind: 'settled' }
}

const toldOf = async (parts: IbParts, repos: IbLoadRepos, today: ISODate, a: IbAssumption): Promise<Told | null> =>
  assumedTold(a, today) ?? (await settledTold(parts, repos, today))

/**
 * The decision of `withdrawTakeProfits`, for a caller that holds the run's lock (it never takes it): the told take-profits among `dates`
 * (distinct, ascending) that the stored prices no longer show reached, one withdrawn line each (`ib-take-profit-withdrawn` for today, `-day`
 * for a past day). Each withdrawn day's `take-profit` mark is removed here, before its line is answered, so the caller sends the line after
 * letting the lock go and puts the mark back when no copy was recorded. A date counts only with a mark. A past day counts only when it is
 * from the latest cycle's start and not settled (a settled past day is the owner's); today counts whatever its settle state, as a sale the
 * books no longer hold is taken back whether or not the owner settled the day. The day is judged as `settledTold` judges it (`judgeDay` over
 * the day's sent rows, its stored candles and stored prices): a price still reached is no withdrawal, whatever was settled or booked
 * meanwhile. A day with no sent row, or whose newest sent row has no placed limit take-profit, is left with its mark. The line names the
 * price the mark holds (the one told); a mark without one takes the newest row's. `parts`: the run's parts for the order day when the
 * caller has them; absent, they are read, and only when a date has a mark.
 */
async function withdrawalsLocked(deps: DayDeps, run: IbRunRow, dates: readonly ISODate[], parts?: IbParts): Promise<Line[]> {
  const { ibDayNoticeRepo } = deps.repos
  if (!ibDayNoticeRepo) return []
  const marked: { date: ISODate; price: bigint | null }[] = []
  for (const date of [...new Set(dates)].sort()) {
    const mark = await ibDayNoticeRepo.get(run.id, date, TAKE_PROFIT)
    if (mark !== null) marked.push({ date, price: mark.price })
  }
  if (marked.length === 0) return []
  const now = nyNowOf(deps)
  const loaded = parts ?? (await loadIbParts(run, deps.repos, orderDay(now)))
  const cycle = loaded.cycles.at(-1)
  if (cycle === undefined) return []
  const due = marked.filter(({ date }) => date === now.today || (date >= cycle.startDate && !isSettled(loaded, date)))
  // `loadIbParts` reads no candle of a day with a settle mark unless it is the order day: only today can be such a day here.
  const unread = due.map((d) => d.date).filter((d) => d !== loaded.assumeBefore && loaded.settled.some((s) => s.tradeDate === d))
  const bars = unread.length === 0 ? loaded.bars : [...loaded.bars, ...(await deps.repos.priceBarRepo.barsOn(run.ticker, unread))]
  const priceSplits = priceSplitsOf(loaded.priceSplits, loaded.corrections, closedOnOf(loaded.run))
  const lines: Line[] = []
  for (const { date, price } of due) {
    const sent = loaded.sent.find((s) => s.tradeDate === date)
    if (sent === undefined || (sent.cycleSeq !== null && sent.cycleSeq < cycle.seq)) continue
    const { orders, judgement } = judgeDay({
      date, rows: sent.rows, bars, stored: loaded.closes.find((c) => c.date === date), priceSplits,
      ticker: run.ticker, before: closeBefore(loaded.closes, date),
    })
    if (judgement?.outcome === 'filled') continue
    const tp = orders?.find((o) => o.kind === TAKE_PROFIT && o.type === 'limit' && o.price !== null)
    if (tp === undefined || tp.price === null) continue
    const text = renderIbTakeProfitWithdrawn({ name: run.name, ticker: run.ticker, price: price ?? tp.price, date, today: date === now.today }, langOf(deps.digestLang))
    await ibDayNoticeRepo.remove(run.id, date, TAKE_PROFIT)
    lines.push({ date, text, price })
  }
  return lines
}

/** One line to the chats and the notifications table; how many copies were recorded. */
async function broadcastLine(deps: DayDeps, run: IbRunRow, date: ISODate, text: string): Promise<number> {
  const { recorded } = await broadcastNotice(
    { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
    run.id, text, { kind: 'ib-take-profit', label: '[ib-take-profit] notice failed:', extra: { tradeDate: date } },
  )
  return recorded
}

/**
 * The told take-profits among `dates` that the stored prices no longer show reached, taken back with one line each (what
 * `withdrawalsLocked` decides). Under the run's lock the decision is made and each withdrawn day's mark is removed; the lines are sent after
 * the lock is let go (never through a Telegram send), and a line that recorded no copy puts its mark back under the lock, so that it is
 * tried again and the owner is told once. A crash between the removal and the record loses that one line. Never call it from a locked
 * section of the same run (the lock is not re-entrant): `notifyIbTakeProfit` uses `withdrawalsLocked`. Answers the lines recorded; a failed decision
 * is the caller's to log, a failed put-back is logged per line.
 */
export async function withdrawTakeProfits(deps: DayDeps, run: IbRunRow, dates: readonly ISODate[]): Promise<number> {
  const lines = await withRunLock(run.id, () => withdrawalsLocked(deps, run, dates))
  return sendWithdrawn(deps, run, lines)
}

/**
 * The withdrawn lines sent in order; a line with no recorded copy has its mark put back, with its price, under the lock. A line whose put-back fails is
 * logged and the others go on (so does the told line after them). Answers the lines recorded.
 */
async function sendWithdrawn(deps: DayDeps, run: IbRunRow, lines: readonly Line[]): Promise<number> {
  const { ibDayNoticeRepo } = deps.repos
  let told = 0
  for (const { date, text, price } of lines) {
    try {
      if ((await broadcastLine(deps, run, date, text)) >= 1) told++
      else if (ibDayNoticeRepo) await withRunLock(run.id, () => ibDayNoticeRepo.put(run.id, date, TAKE_PROFIT, price))
    } catch (e) {
      console.error('[ib-take-profit] withdrawn line failed:', { runId: run.id, tradeDate: date }, String(e))
    }
  }
  return told
}

/** What one run's section of the step decided under the lock: the lines withdrawn (marks removed) and today's told line (mark put). */
async function decideRun(deps: DayDeps, run: IbRunRow, today: ISODate, order: ISODate): Promise<{ withdrawn: Line[]; line: string | null }> {
  const { ibDayLogRepo, ibDayNoticeRepo } = deps.repos
  if (!ibDayLogRepo || !ibDayNoticeRepo) return { withdrawn: [], line: null }
  const parts = await loadIbParts(run, deps.repos, order)
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return { withdrawn: [], line: null }
  const a = assumption(parts, cycle)
  const withdrawn = await withdrawalsLocked(deps, run, [today, ...a.days.map((d) => d.date), ...(a.notCountedYet === null ? [] : [a.notCountedYet])], parts)
  if (!(await ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) || (await ibDayNoticeRepo.has(run.id, today, TAKE_PROFIT))) return { withdrawn, line: null }
  const found = await toldOf(parts, deps.repos, today, a)
  if (found === null) return { withdrawn, line: null }
  await ibDayNoticeRepo.put(run.id, today, TAKE_PROFIT, found.price)
  return { withdrawn, line: renderIbTakeProfit({ ...found, name: run.name, ticker: run.ticker, date: today }, langOf(deps.digestLang)) }
}

/**
 * After a candle run that got as far as the tickers: for each active or paused Infinite Buying run with orders sent today and no line sent
 * for today yet, one Telegram line when the stored prices first show its take-profit price reached: the assumed line when the books count the
 * sale, the settled line when the owner settled the day already and nothing is assumed. Nothing for a booked take-profit, a sale that does
 * not fit the books or a price not reached. Before that, per run, the told take-profits of today and of its unsettled assumed days that the
 * stored prices no longer show reached are taken back (`withdrawalsLocked`, with the parts loaded here). Per run, the parts, the decisions and
 * the marks (today's `take-profit` mark put for a told line, the withdrawn days' marks removed) are one section under the run's lock
 * (`withRunLock`); the lines are sent after it, the withdrawn ones first, then the told one. A line that recorded no copy undoes its mark
 * under the lock again (the told mark removed, a withdrawn mark put back), so a restart or the next collector run does not repeat a line and
 * a line that reached nobody is tried again. The mark is claimed before the send, so two steps of one run tell one line, and a section of
 * another caller run meanwhile sees it. Returns the number of lines told (not the withdrawn ones) and recorded. Never throws; a run that goes
 * wrong is logged and the others go on. Today is New York's date by the job's clock, the parts are loaded with the order day of it.
 * The step has no flag of its own: its one caller is `runPriceBars`, which runs one collector run at a time (its flag, with the takeover and
 * token). A run that hangs more than 30 minutes inside this step is taken over: `stillCurrent` (the job passes its token check; absent:
 * always current) is asked before each run, so the old run, once it resumes, serves no more runs.
 */
export async function notifyIbTakeProfit(deps: DayDeps, stillCurrent: () => boolean = () => true): Promise<number> {
  let told = 0
  try {
    const { ibRunRepo, ibDayLogRepo, ibDayNoticeRepo } = deps.repos
    if (!ibRunRepo || !ibDayLogRepo || !ibDayNoticeRepo) return 0
    const now = nyNowOf(deps)
    const { today } = now
    const order = orderDay(now)
    for (const run of (await ibRunRepo.list()).filter((r) => r.status === 'active' || r.status === 'paused')) {
      if (!stillCurrent()) break
      try {
        const { withdrawn, line } = await withRunLock(run.id, () => decideRun(deps, run, today, order))
        await sendWithdrawn(deps, run, withdrawn)
        if (line === null) continue
        if ((await broadcastLine(deps, run, today, line)) >= 1) told++
        else await withRunLock(run.id, () => ibDayNoticeRepo.remove(run.id, today, TAKE_PROFIT))
      } catch (e) {
        console.error('[ib-take-profit] run failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('[ib-take-profit] notice failed:', String(e))
  }
  return told
}
