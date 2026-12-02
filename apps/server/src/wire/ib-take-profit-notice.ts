import type { ISODate } from '@st/core'
import type { IbSeen } from '@st/strategies/infinite-buying'
import { renderIbTakeProfit, type IbTakeProfitView } from '@st/telegram/ib'
import { assumption, isSettled, type IbAssumption } from '../domain/ib/assumed'
import { dayPrices, judgeDay } from '../domain/ib/day-judgement'
import { loadIbParts, type IbLoadRepos, type IbParts } from '../domain/ib/load'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { priceSplitsOf } from '../domain/ib/splits'
import type { DayDeps } from '../pipeline/day'
import { broadcastNotice } from './broadcast'

const TAKE_PROFIT = 'take-profit'

type Told = Pick<IbTakeProfitView, 'price' | 'shares' | 'seen' | 'settled'>

/** Where the price was seen as the line words it; null for the day's high alone when no high is stored (nothing then says where). */
function seenOf(seen: IbSeen, high: bigint | null): IbTakeProfitView['seen'] | null {
  if (seen.by === 'candle') return { by: 'candle', at: new Date(seen.startAt * 1000).toISOString(), session: seen.session }
  return high === null ? null : { by: 'day-high', high }
}

/**
 * The take-profit of `today` as the books assume it: the early day (before its close is counted) when its sale counts, or the take-profit
 * row of an assumed day with its close stored when it is filled and says where its price was seen. A row filled by the close alone (no
 * stored high, no candle) says nothing of where: the next morning's message explains it as before. A `misfit` or `booked` early day, a flagged
 * day and a row that is not filled are not told.
 */
function assumedTold(a: IbAssumption, today: ISODate): Told | null {
  const early = a.early.find((e) => e.date === today)
  if (early !== undefined) {
    if (early.why !== 'assumed' || early.order.price === null) return null
    const seen = seenOf(early.seen, null)
    return seen === null ? null : { price: early.order.price, shares: early.order.shares, seen, settled: false }
  }
  const day = a.days.find((d) => d.date === today)
  if (day === undefined || day.flag !== null) return null
  const row = day.rows.find((r) => r.order.kind === TAKE_PROFIT && r.outcome === 'filled' && r.seen !== null)
  if (row === undefined || row.seen === null || row.order.price === null) return null
  const seen = seenOf(row.seen, day.high)
  return seen === null ? null : { price: row.order.price, shares: row.order.shares, seen, settled: false }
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
  const priceSplits = priceSplitsOf(parts.priceSplits, parts.corrections)
  const stored = parts.closes.find((c) => c.date === today)
  // `loadIbParts` reads no candle of a day that has a settle mark (nothing is judged for it) unless it is the order day: read today's once.
  const marked = parts.settled.some((d) => d.tradeDate === today)
  const bars = marked && today !== parts.assumeBefore ? await repos.priceBarRepo.barsOn(parts.run.ticker, [today]) : parts.bars
  const { judgement } = judgeDay({ date: today, rows: sent.rows, bars, stored, priceSplits })
  if (judgement === null || judgement.outcome !== 'filled' || judgement.seen === null || judgement.order.price === null) return null
  const seen = seenOf(judgement.seen, dayPrices(today, stored, priceSplits).high)
  return seen === null ? null : { price: judgement.order.price, shares: judgement.order.shares, seen, settled: true }
}

async function toldOf(deps: DayDeps, run: IbRunRow, today: ISODate, order: ISODate): Promise<Told | null> {
  const parts = await loadIbParts(run, deps.repos, order)
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return null
  return assumedTold(assumption(parts, cycle), today) ?? (await settledTold(parts, deps.repos, today))
}

/**
 * After a candle run that got as far as the tickers: for each active or paused Infinite Buying run with orders sent today and no line sent
 * for today yet, one Telegram line when the stored prices first show its take-profit price reached: the assumed line when the books count the
 * sale, the settled line when the owner settled the day already and nothing is assumed. Nothing for a booked take-profit, a sale that does
 * not fit the books or a price not reached. Read without the run lock, as `/status` does; today is New York's date by the job's clock, the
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
        if (!(await ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) || (await ibDayNoticeRepo.has(run.id, today, TAKE_PROFIT))) continue
        const found = await toldOf(deps, run, today, order)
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
