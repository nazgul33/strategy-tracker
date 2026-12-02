import type { ISODate } from '@st/core'
import { etTime } from '../../wire/deps'
import type { DayBar, PriceBarRepo } from '../repo-types'
import type { IbRefPriceRepo, IbRefPriceRow } from './repo-types'

export interface ReferencePriceDeps {
  repos: { ibRefPriceRepo: IbRefPriceRepo; priceBarRepo?: Pick<PriceBarRepo, 'barsOn'> }
  fetchPreMarketPrice?: (ticker: string, date: ISODate) => Promise<bigint | null>
}

/** From this New York time on, a reading of the day's plan may store the day's reference price from the stored 04:00 candle. */
export const REFERENCE_FROM_CANDLE_AT = { hour: 7, minute: 30 }
const CANDLE_START = '04:00'

const hhmm = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`

/** True from 07:30 New York on, for a time given as 'HH:MM' New York time. Before it the passes of the 04:30 job own the day's reference price. */
export function candleReferenceOpenAt(time: string): boolean {
  return time >= hhmm(REFERENCE_FROM_CANDLE_AT.hour, REFERENCE_FROM_CANDLE_AT.minute)
}

export function candleReferenceOpen(now: Date): boolean {
  return candleReferenceOpenAt(etTime(now))
}

/** The close of the day's stored 30-minute candle that starts at 04:00 New York (session `pre`), when it is above 0. */
export function candleClose(bars: readonly DayBar[], day: ISODate): bigint | null {
  const bar = bars.find((b) => b.tradeDate === day && b.session === 'pre' && etTime(new Date(b.startAt * 1000)) === CANDLE_START)
  return bar && bar.close > 0n ? bar.close : null
}

/**
 * The stored reference price of the ticker and day, or the one stored now: the pre-market price when one above 0 is fetched, else the close
 * of the day's stored 04:00 candle when the repositories carry candles (both source `premarket`), else the last close given (source
 * `last-close`). With none of the three nothing is stored and the answer is null. A fetch that throws counts as no price and is logged;
 * the candles are read only when the fetch gave no price.
 */
export async function referencePrice(deps: ReferencePriceDeps, ticker: string, day: ISODate, lastClose: bigint): Promise<IbRefPriceRow>
export async function referencePrice(deps: ReferencePriceDeps, ticker: string, day: ISODate, lastClose: bigint | null): Promise<IbRefPriceRow | null>
export async function referencePrice(deps: ReferencePriceDeps, ticker: string, day: ISODate, lastClose: bigint | null): Promise<IbRefPriceRow | null> {
  const stored = await deps.repos.ibRefPriceRepo.get(ticker, day)
  if (stored) return stored
  let price: bigint | null = null
  try {
    const fetched = (await deps.fetchPreMarketPrice?.(ticker, day)) ?? null
    price = fetched !== null && fetched > 0n ? fetched : null
  } catch (e) {
    console.error('pre-market price fetch failed:', ticker, String(e))
  }
  if (price === null && deps.repos.priceBarRepo) price = candleClose(await deps.repos.priceBarRepo.barsOn(ticker, [day]), day)
  if (price === null && lastClose === null) return null
  return deps.repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: day, price: price ?? lastClose!, source: price === null ? 'last-close' : 'premarket' })
}

/**
 * The reference price a reading of the order day's plan stands on: the stored one, or, for an order day that is New York's today and from
 * 07:30 on, the one stored now from the day's 04:00 candle (the first reading wins, so the page and the send use one price). It never asks
 * the provider and never stores a last close. Null: the plan is provisional. Call it inside the run lock.
 * The cut-off is a clock check: a pass of the 04:30 job still running at 07:30 would find the row a reading stored and not ask its request.
 */
export function readingReference(
  deps: { repos: ReferencePriceDeps['repos']; now: { today: ISODate; time: string } }, ticker: string, orderDay: ISODate,
): Promise<IbRefPriceRow | null> {
  if (orderDay === deps.now.today && candleReferenceOpenAt(deps.now.time)) return referencePrice({ repos: deps.repos }, ticker, orderDay, null)
  return deps.repos.ibRefPriceRepo.get(ticker, orderDay)
}
