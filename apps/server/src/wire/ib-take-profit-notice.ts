import type { ISODate } from '@st/core'
import type { IbSeen } from '@st/strategies/infinite-buying'
import { renderIbTakeProfit, renderIbTakeProfitWithdrawn, type IbTakeProfitSeenBy, type IbTakeProfitView } from '@st/telegram/ib'
import { assumption, isSettled, type IbAssumption } from '../domain/ib/assumed'
import { closeBefore } from '../domain/ib/candle-check'
import { dayPrices, judgeDay } from '../domain/ib/day-judgement'
import { loadIbParts, type IbLoadRepos, type IbParts } from '../domain/ib/load'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { closedOnOf } from '../domain/ib/closed'
import { priceSplitsOf } from '../domain/ib/splits'
import type { DayDeps } from '../pipeline/day'
import { broadcastNotice } from './broadcast'

const TAKE_PROFIT = 'take-profit'

type Told = Pick<IbTakeProfitView, 'price' | 'shares'> & IbTakeProfitSeenBy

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
 * The told take-profits among `dates` (distinct, ascending) that the stored prices no longer show reached: one withdrawn line each
 * (`ib-take-profit-withdrawn` for today, `-day` for a past day), and the day's `take-profit` mark removed once a copy was recorded, so that a
 * later run showing the price reached again tells it again. A date counts only with a mark. A past day counts only when it is from the latest
 * cycle's start and not settled (a settled past day is the owner's); today counts whatever its settle state, as a sale the books no longer
 * hold is taken back whether or not the owner settled the day. The day is judged as `settledTold` judges it (`judgeDay` over the day's sent
 * rows, its stored candles and stored prices): a price still reached is no withdrawal, whatever was settled or booked meanwhile. A day with no
 * sent row, or whose newest sent row has no placed limit take-profit, is left with its mark. `parts`: the run's parts for the order day when the
 * caller has them; absent, they are read, and only when a date has a mark. Read without the run lock. Answers the lines told and unmarked;
 * a failure is the caller's to log.
 */
export async function withdrawTakeProfits(deps: DayDeps, run: IbRunRow, dates: readonly ISODate[], parts?: IbParts): Promise<number> {
  const { ibDayNoticeRepo } = deps.repos
  if (!ibDayNoticeRepo) return 0
  const marked: ISODate[] = []
  for (const d of [...new Set(dates)].sort()) if (await ibDayNoticeRepo.has(run.id, d, TAKE_PROFIT)) marked.push(d)
  if (marked.length === 0) return 0
  const now = nyNowOf(deps)
  const loaded = parts ?? (await loadIbParts(run, deps.repos, orderDay(now)))
  const cycle = loaded.cycles.at(-1)
  if (cycle === undefined) return 0
  const due = marked.filter((d) => d === now.today || (d >= cycle.startDate && !isSettled(loaded, d)))
  // `loadIbParts` reads no candle of a day with a settle mark unless it is the order day: only today can be such a day here.
  const unread = due.filter((d) => d !== loaded.assumeBefore && loaded.settled.some((s) => s.tradeDate === d))
  const bars = unread.length === 0 ? loaded.bars : [...loaded.bars, ...(await deps.repos.priceBarRepo.barsOn(run.ticker, unread))]
  const priceSplits = priceSplitsOf(loaded.priceSplits, loaded.corrections, closedOnOf(loaded.run))
  let told = 0
  for (const date of due) {
    const sent = loaded.sent.find((s) => s.tradeDate === date)
    if (sent === undefined || (sent.cycleSeq !== null && sent.cycleSeq < cycle.seq)) continue
    const { orders, judgement } = judgeDay({
      date, rows: sent.rows, bars, stored: loaded.closes.find((c) => c.date === date), priceSplits,
      ticker: run.ticker, before: closeBefore(loaded.closes, date),
    })
    if (judgement?.outcome === 'filled') continue
    const tp = orders?.find((o) => o.kind === TAKE_PROFIT && o.type === 'limit' && o.price !== null)
    if (tp === undefined || tp.price === null) continue
    const text = renderIbTakeProfitWithdrawn({ name: run.name, ticker: run.ticker, price: tp.price, date, today: date === now.today }, deps.digestLang)
    const { recorded } = await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
      run.id, text, { kind: 'ib-take-profit', label: '[ib-take-profit] notice failed:', extra: { tradeDate: date } },
    )
    if (recorded < 1) continue
    await ibDayNoticeRepo.remove(run.id, date, TAKE_PROFIT)
    told++
  }
  return told
}

/**
 * After a candle run that got as far as the tickers: for each active or paused Infinite Buying run with orders sent today and no line sent
 * for today yet, one Telegram line when the stored prices first show its take-profit price reached: the assumed line when the books count the
 * sale, the settled line when the owner settled the day already and nothing is assumed. Nothing for a booked take-profit, a sale that does
 * not fit the books or a price not reached. Before that, per run, the told take-profits of today and of its unsettled assumed days that the
 * stored prices no longer show reached are taken back (`withdrawTakeProfits`, with the parts loaded here). Read without the run lock, as `/status` does; today is New York's date by the job's clock, the
 * parts are loaded with the order day of it.
 * The run's mark (`ib_day_notices`, kind `take-profit`) is written only when the broadcast recorded a copy, so a restart or the next collector
 * run does not repeat the line and a line that reached nobody is tried again. Returns the number of lines told and marked. Never throws; a run
 * that goes wrong is logged and the others go on.
 * The step has no flag of its own: its one caller is `runPriceBars`, which runs one collector run at a time (its flag, with the takeover and
 * token). A run that hangs more than 30 minutes inside this step is taken over, and the next run's step could then overlap with it and race
 * the read of a mark with its write: `stillCurrent` (the job passes its token check; absent: always current) is asked before each run, so the
 * old run, once it resumes, serves no more runs.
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
        const parts = await loadIbParts(run, deps.repos, order)
        const cycle = parts.cycles.at(-1)
        if (cycle === undefined) continue
        const a = assumption(parts, cycle)
        await withdrawTakeProfits(deps, run, [today, ...a.days.map((d) => d.date), ...(a.notCountedYet === null ? [] : [a.notCountedYet])], parts)
        if (!(await ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) || (await ibDayNoticeRepo.has(run.id, today, TAKE_PROFIT))) continue
        const found = await toldOf(parts, deps.repos, today, a)
        if (found === null) continue
        const text = renderIbTakeProfit({ ...found, name: run.name, ticker: run.ticker, date: today }, deps.digestLang)
        const { recorded } = await broadcastNotice(
          { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
          run.id, text, { kind: 'ib-take-profit', label: '[ib-take-profit] notice failed:', extra: { tradeDate: today } },
        )
        if (recorded < 1) continue
        await ibDayNoticeRepo.put(run.id, today, TAKE_PROFIT)
        told++
      } catch (e) {
        console.error('[ib-take-profit] run failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('[ib-take-profit] notice failed:', String(e))
  }
  return told
}
