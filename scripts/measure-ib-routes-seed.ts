/**
 * The story and the writes of `measure-ib-routes.ts`: one Infinite Buying run whose first cycle has 727 settled trading days, 3 open (assumed) days and the order day, written through
 * the real repositories so that the routes read what a real run would have stored. Not part of the smoke.
 *
 * The prices keep the shape of `ib-sim-scale.test.ts` (a 04:00 `pre` candle and regular candles, 1-hour candles on the older days and 30-minute
 * candles on the last 60) but oscillate: a daily wave on a drift that falls hard once (T goes into reverse mode), recovers, falls a little and
 * then keeps falling slowly, so that orders fill on most days through the last one and no price reaches the take-profit (the cycle never ends). The run is the sim's own result:
 * its fills and day rows are stored as a real run settled as assumed every evening would have stored them, except the three days before the order
 * day D, which are neither settled nor booked (a real run's assumed days), and D, which has its stored orders, sent row and 04:00 candle only.
 */
import { addDays, isTradingDay, nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { roundDiv } from '../packages/core/src/money'
import type { OHLCBar } from '../packages/market-data/src/yahoo'
import type { BarSize, IntradayBar } from '../packages/market-data/src/intraday'
import { defaultIbSettings, IB_ENGINE_VERSION, type IbSettings } from '../packages/strategies/src/ib/types'
import type { getRepos } from '../apps/server/src/db/repos'
import { partsOfPlan } from '../apps/server/src/domain/ib/fix-day'
import { ordersOf } from '../apps/server/src/domain/ib/sent-orders'
import type { IbPlanView } from '../apps/server/src/domain/ib/view'
import type { SimBar } from '../apps/server/src/domain/repo-types'
import { nyInstant, sentMoment } from '../apps/server/src/sim/ib-sim-prices'
import type { IbSimResult } from '../apps/server/src/sim/ib-sim-types'

export const TICKER = 'SIMQ'
export const COST_PPM = 700
export const TRADING_DAYS = 731
const FIRST_DAY: ISODate = '2024-01-02'
/** A drift down with falls hard enough to push T into reverse mode and rises that stay below the take-profit, in [days, ppm a day] segments. */
const DRIFT_SEGMENTS: [days: number, ppm: number][] = [[150, -1_500], [120, -9_000], [160, 2_500], [150, -1_500], [151, -2_500]]
/** A daily wave (ppm of the previous close, a period of ten days), so that buys and sells fill on most days. */
const WAVE_PPM = [20_000, 30_000, 10_000, -20_000, -35_000, -20_000, 15_000, 35_000, 5_000, -40_000]
const CANDLE_DAYS = 60
const START_CLOSE = 100_000n
/** The last days before the order day that are neither settled nor booked. */
const UNSETTLED_DAYS = 3

export interface Story { settings: IbSettings; dates: ISODate[]; daily: OHLCBar[]; candles: SimBar[]; from: ISODate; to: ISODate }

const bar = (date: ISODate, close: bigint): OHLCBar => ({ date, open: close, high: close, low: close, close })

function candle(size: BarSize, date: ISODate, hhmm: string, session: SimBar['session'], o: { open?: bigint; high: bigint; close: bigint }): SimBar {
  return { size, startAt: nyInstant(date, hhmm), tradeDate: date, session, open: o.open ?? o.close, high: o.high, close: o.close }
}

export function buildStory(): Story {
  const dates: ISODate[] = [FIRST_DAY]
  while (dates.length < TRADING_DAYS) dates.push(nextTradingDay(dates.at(-1)!))
  const daily: OHLCBar[] = []
  for (let n = 20; n >= 1; n--) {
    const d = addDays(FIRST_DAY, -n)
    if (isTradingDay(d)) daily.push(bar(d, START_CLOSE))
  }
  const candles: SimBar[] = []
  const drift = DRIFT_SEGMENTS.flatMap(([n, ppm]) => Array<number>(n).fill(ppm))
  let close = START_CLOSE
  dates.forEach((d, i) => {
    const prev = close
    close = roundDiv(close * BigInt(1_000_000 + drift[i]! + WAVE_PPM[i % WAVE_PPM.length]!), 1_000_000n * 100n) * 100n
    const high = close > prev ? close : prev
    daily.push({ ...bar(d, close), high })
    if (i >= dates.length - CANDLE_DAYS) {
      candles.push(
        candle('30m', d, '04:00', 'pre', { high: prev, close: prev }),
        candle('30m', d, '09:30', 'regular', { open: prev, high, close }),
        candle('30m', d, '15:30', 'regular', { open: prev, high, close }),
      )
    } else {
      candles.push(candle('1h', d, '04:00', 'pre', { open: prev, high: prev, close: prev }), candle('1h', d, '09:30', 'regular', { open: prev, high, close }))
    }
  })
  const settings: IbSettings = { ...defaultIbSettings(TICKER, 100_000), splits: 20, takeProfitPpm: 100_000, volatilityPpm: 100_000, poolCents: 100_000_000 }
  return { settings, dates, daily, candles, from: FIRST_DAY, to: dates.at(-1)! }
}

const toIntraday = (c: SimBar): IntradayBar => ({
  startAt: c.startAt, endAt: c.startAt + (c.size === '1h' ? 3600 : 1800), tradeDate: c.tradeDate, session: c.session,
  open: c.open, high: c.high, low: [c.open, c.close, c.high].reduce((a, b) => (b < a ? b : a)), close: c.close, volume: 0n,
})

type Repos = ReturnType<typeof getRepos>

export interface Seeded { runId: number; orderDay: ISODate; unsettledFrom: ISODate }

/** Writes the run, the sim's settled fills and days, each day's price, parts and `morning` row through D, the closes and the candles; D's close is not stored. */
export async function seedRun(repos: Repos, story: Story, sim: IbSimResult): Promise<Seeded> {
  const orderDay = story.to
  let unsettledFrom = orderDay
  for (let i = 0; i < UNSETTLED_DAYS; i++) unsettledFrom = prevTradingDay(unsettledFrom)

  const runId = await repos.ibRunRepo.create({ ...story.settings, ticker: TICKER, name: 'measure', costPpm: COST_PPM, startDate: story.from })

  for (const b of story.daily) {
    if (b.date < orderDay) await repos.priceHistoryRepo.upsertClose({ ticker: TICKER, tradeDate: b.date, close: b.close, high: b.high })
  }
  for (const size of ['1h', '30m'] as const) {
    const bars = story.candles.filter((c) => c.size === size && (c.tradeDate < orderDay || c.session === 'pre')).map(toIntraday)
    const key = await repos.priceBarRepo.providerSplitsKey(TICKER)
    const outcome = await repos.priceBarRepo.store(TICKER, size, bars, orderDay, key)
    if (outcome !== 'stored') throw new Error(`storing the ${size} candles: ${outcome}`)
  }

  const settledDays = sim.days.filter((d) => d.date < unsettledFrom).map((d) => ({ tradeDate: d.date, how: 'assumed' as const }))
  const fills = sim.fills.filter((f) => f.filledOn < unsettledFrom).map((f) => ({
    runId, side: f.side, shares: f.shares, price: f.price, fee: f.fee, filledOn: f.filledOn, source: f.source, orderKind: f.orderKind, orderPrice: f.orderPrice, dayPart: f.dayPart,
  }))
  const cycle = await repos.ibCycleRepo.latest(runId)
  await repos.ibSettledDayRepo.settle(runId, { cycleId: cycle!.id, how: 'assumed', endedCycle: false }, settledDays, fills)

  // Each day as the 04:30 job leaves it: the stored price, and the `morning` row written with the day's two parts.
  for (const d of sim.days) {
    const at = sentMoment(d.date, d.candles)
    const orders = ordersOf(d.ordersJson)
    if (orders === null || d.refPrice === null || d.refSource !== 'premarket') throw new Error(`${d.date}: no orders or no pre-market price to store`)
    const { row: ref } = await repos.ibRefPriceRepo.insertIfAbsent({ ticker: TICKER, tradeDate: d.date, price: d.refPrice, source: d.refSource, pricedAt: at })
    // The plan as far as `partsOfPlan` reads it, back from the sim's three texts.
    const plan = { ...JSON.parse(d.stateJson), date: d.date, orders, explain: JSON.parse(d.explainJson) } as IbPlanView
    const logId = await repos.ibDayPlanRepo.fix(partsOfPlan({ runId, cycleSeq: d.cycleSeq, plan, ref, at }), {
      runId, tradeDate: d.date, kind: 'morning', stateJson: d.stateJson, ordersJson: d.ordersJson, explainJson: d.explainJson, engineVersion: IB_ENGINE_VERSION,
      at, parts: 'both',
    })
    if (logId === null) throw new Error(`${d.date}: the day's parts were not written`)
  }
  return { runId, orderDay, unsettledFrom }
}
