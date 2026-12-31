import { prevTradingDay, nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import type { IbCycleRow, IbDayLogRow, IbFillRow } from '../src/domain/ib/repo-types'
import { settleAsAssumed } from '../src/domain/ib/settle'
import type { DayDeps } from '../src/pipeline/day'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant, simReferencePrice } from '../src/sim/ib-sim-prices'
import { makeFakes } from './http-fakes'
import type { SimStory } from './ib-sim-story'

/**
 * A real run on the test fakes, created on `story.firstDay`; each trading day: the day's candles stored, the 04:30 job at 04:30:00 New York
 * (the 04:00 candle is the reference price: no pre-market request), the day's close and high stored, then "Filled as assumed" at 17:00.
 */
export async function driveRealRun(story: SimStory): Promise<{ fills: IbFillRow[]; logs: IbDayLogRow[]; cycles: IbCycleRow[] }> {
  const f = makeFakes()
  const { ticker } = story
  const runId = await f.repos.ibRunRepo.create({ ...story.settings, ticker, name: 'parity', costPpm: story.costPpm, startDate: story.firstDay })
  const run = (await f.repos.ibRunRepo.get(runId))!
  const daily = new Map(story.daily.map((b) => [b.date, b]))
  for (const b of story.daily) if (b.date < story.firstDay) await f.repos.priceHistoryRepo.upsertClose({ ticker, tradeDate: b.date, close: b.close, high: b.high })

  let day: ISODate = story.firstDay
  const deps: DayDeps = {
    today: () => day,
    now: () => new Date(nyInstant(day, '04:30') * 1000),
    fetchLastClose: async (tk) => {
      const date = prevTradingDay(day)
      const stored = (await f.repos.priceHistoryRepo.listForTicker(tk)).find((r) => r.tradeDate === date)
      if (!stored) throw new Error(`no stored close for ${tk} on ${date}`)
      return { date, close: stored.close }
    },
    crossCheck: async () => ({ agree: true }),
    send: async () => {},
    allowedChatIds: ['c1'],
    repos: f.repos,
    params: () => DEFAULT_MR_PARAMS,
    digestLang: 'en',
  }
  const candlesOf = new Map<ISODate, typeof story.candles>()
  for (const c of story.candles) candlesOf.set(c.tradeDate, [...(candlesOf.get(c.tradeDate) ?? []), c])

  for (; day <= story.lastDay; day = nextTradingDay(day)) {
    for (const c of candlesOf.get(day) ?? []) {
      f.bars.rows.push({
        startAt: c.startAt, endAt: c.startAt + 1800, tradeDate: day, session: c.session, open: c.open, high: c.high, low: c.open < c.close ? c.open : c.close,
        close: c.close, volume: 0n, ticker, barSize: '30m',
      })
    }
    // A day without a reference candle stands on the last close in the simulator; the real run is given that close as the day's price.
    const size = candlesOf.get(day)?.length ? '30m' : 'none'
    if (simReferencePrice(day, { size, bars: (candlesOf.get(day) ?? []).map((c) => ({ ...c })) }) === null) {
      const last = (await f.repos.priceHistoryRepo.listForTicker(ticker)).find((r) => r.tradeDate === prevTradingDay(day))!
      await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: day, price: last.close, source: 'premarket' })
    }
    const result = await runIbMorning(deps, { kind: 'retry' })
    if (typeof result === 'string' || result.sent !== 1) throw new Error(`the 04:30 job on ${day}: ${JSON.stringify(result)}`)
    const b = daily.get(day)!
    await f.repos.priceHistoryRepo.upsertClose({ ticker, tradeDate: day, close: b.close, high: b.high })
    const settled = await settleAsAssumed(run, day, { repos: f.repos, now: { today: day, time: '17:00', at: nyInstant(day, '17:00') } }, { acceptCycleEnd: true })
    if (settled.days.map((s) => s.date).join() !== day || settled.left.length > 0) throw new Error(`settling ${day}: ${JSON.stringify(settled)}`)
  }
  return { fills: await f.repos.ibFillRepo.listForRun(runId), logs: [...f.ib.logs], cycles: await f.repos.ibCycleRepo.listForRun(runId) }
}
