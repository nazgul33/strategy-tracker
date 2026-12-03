import { addDays, isTradingDay, nextTradingDay, prevTradingDay } from '@st/calendar'
import { DomainError, type ISODate } from '@st/core'
import type { OHLCBar } from '@st/market-data'
import { defaultIbSettings, IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { barReady, oneBarTicker } from '../domain/bar-ready'
import { IbBadInput, parseIbSettings } from '../domain/ib/runs'
import type { PriceBarRepo } from '../domain/repo-types'
import { isInt32 } from '../domain/vr/runs'
import { simulateIb } from './ib-sim'
import { simFigures } from './ib-sim-figures'
import type { IbSimInput, IbSimRepo } from './ib-sim-types'

export const SIM_REACH_DAYS = 730
export const SIM_LEAD_DAYS = 20

export const realDay = (v: unknown): v is ISODate =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && addDays(v, 0) === v

/** Throws IbBadInput('from' | 'to' | 'range'): from a real day not before today - 730 days; to a real day not after the last finished trading day; from <= to; a trading day between. */
export function parseSimRange(body: any, today: ISODate): { from: ISODate; to: ISODate } {
  const from = body?.from
  const to = body?.to
  if (!realDay(from) || from < addDays(today, -SIM_REACH_DAYS)) throw new IbBadInput('from')
  if (!realDay(to) || to > prevTradingDay(today)) throw new IbBadInput('to')
  if (from > to || (isTradingDay(from) ? from : nextTradingDay(from)) > to) throw new IbBadInput('range')
  return { from, to }
}

/** The ticker (oneBarTicker, else 'ticker'), the range, poolCents (isInt32, else 'poolCents'), the settings (parseIbSettings over defaultIbSettings(ticker, poolCents)) and costPpm (default given). */
export function parseIbSimBody(body: unknown, defaultCostPpm: number, today: ISODate): IbSimInput {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const ticker = oneBarTicker(b.ticker)
  if (ticker === null) throw new IbBadInput('ticker')
  const range = parseSimRange(b, today)
  if (!isInt32(b.poolCents)) throw new IbBadInput('poolCents')
  const { settings, costPpm } = parseIbSettings(b, defaultIbSettings(ticker, b.poolCents))
  return { ticker, ...range, settings, costPpm: costPpm ?? defaultCostPpm }
}

export interface IbSimDeps {
  repos: { ibSimRepo: IbSimRepo; priceBarRepo: Pick<PriceBarRepo, 'status' | 'simBars' | 'tickers'> }
  fetchDailyBars: (ticker: string, from: string, to: string) => Promise<OHLCBar[]>
  today: () => ISODate
}

const dailyOf = (ticker: string, range: { from: ISODate; to: ISODate }, deps: IbSimDeps): Promise<OHLCBar[]> =>
  deps.fetchDailyBars(ticker, addDays(range.from, -SIM_LEAD_DAYS), range.to)

/** The daily bars from `from` - 20 days through `to`, through the bar cache; their number. MarketDataError propagates. */
export async function readSimDaily(ticker: string, range: { from: ISODate; to: ISODate }, deps: IbSimDeps): Promise<number> {
  return (await dailyOf(ticker, range, deps)).length
}

/**
 * DomainError('ticker-held') when the ticker is held, DomainError('bars-not-ready') when barReady says a step is needed (both before anything
 * is written); then the daily bars (MarketDataError propagates); DomainError('not-enough-bars') when none is dated in the range; simBars(ticker,
 * from, to); simulateIb; simFigures; insert; then useForSim(ticker, today): a stored sim is the use, a sim that fails writes nothing, and a failure to mark the use is logged and the id still answers. The new id.
 */
export async function runIbSim(input: IbSimInput, deps: IbSimDeps): Promise<number> {
  const { priceBarRepo, ibSimRepo } = deps.repos
  const today = deps.today()
  const row = (await priceBarRepo.status()).find((r) => r.ticker === input.ticker)
  const ready = barReady(row, prevTradingDay(today), today)
  if (ready.held) throw new DomainError('ticker-held')
  if (ready.bars30m !== 'done' || ready.bars1h !== 'done') throw new DomainError('bars-not-ready')

  const daily = await dailyOf(input.ticker, input, deps)
  if (!daily.some((b) => b.date >= input.from && b.date <= input.to)) throw new DomainError('not-enough-bars')
  const candles = await priceBarRepo.simBars(input.ticker, input.from, input.to)
  const result = simulateIb(input, { daily, candles })
  const { figures, cycles } = simFigures(result, input.settings.poolCents)
  const id = await ibSimRepo.insert({
    ticker: input.ticker, from: input.from, to: input.to, firstDay: result.firstDay, lastDay: result.lastDay, settings: input.settings, costPpm: input.costPpm,
    engineVersion: IB_ENGINE_VERSION, figures, stopReason: result.stop?.reason ?? null, stoppedOn: result.stop?.on ?? null,
  }, cycles, result.days)
  try {
    await priceBarRepo.tickers.useForSim(input.ticker, today)
  } catch (e) {
    console.error(`[ib-sim] could not mark ${input.ticker} used for the sim ${id}: ${e instanceof Error ? e.message : String(e)}`)
  }
  return id
}
