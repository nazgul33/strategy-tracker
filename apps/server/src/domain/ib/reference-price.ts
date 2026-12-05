import type { ISODate } from '@st/core'
import { etTime } from '../ny-time'
import type { DayBar, PriceBarRepo } from '../repo-types'
import type { IbRefPriceRepo, IbRefPriceRow } from './repo-types'

export interface ReferencePriceDeps {
  repos: { ibRefPriceRepo: IbRefPriceRepo; priceBarRepo?: Pick<PriceBarRepo, 'barsOn'> }
  fetchPreMarketPrice?: (ticker: string, date: ISODate) => Promise<bigint | null>
}

const CANDLE_START = '04:00'

/** The close of the day's stored 30-minute candle that starts at 04:00 New York (session `pre`), when it is above 0. */
export function candleClose(bars: readonly DayBar[], day: ISODate): bigint | null {
  const bar = bars.find((b) => b.tradeDate === day && b.session === 'pre' && etTime(new Date(b.startAt * 1000)) === CANDLE_START)
  return bar && bar.close > 0n ? bar.close : null
}

/**
 * The stored reference price of the ticker and day (`storedNow` false, nothing asked), else the pre-market price when one above 0 is fetched,
 * else the close of the day's stored 04:00 candle, stored as `premarket` (`storedNow`: this call's insert wrote the row, not another
 * writer's). With neither nothing is stored and the answer is null: the last close is never a day's reference price. A fetch that throws
 * counts as no price and is logged; the candles are read only when the fetch gave no price.
 */
export async function storeReference(
  deps: ReferencePriceDeps, ticker: string, day: ISODate,
): Promise<{ row: IbRefPriceRow; storedNow: boolean } | null> {
  const stored = await deps.repos.ibRefPriceRepo.get(ticker, day)
  if (stored) return { row: stored, storedNow: false }
  let price: bigint | null = null
  try {
    const fetched = (await deps.fetchPreMarketPrice?.(ticker, day)) ?? null
    price = fetched !== null && fetched > 0n ? fetched : null
  } catch (e) {
    console.error('pre-market price fetch failed:', ticker, String(e))
  }
  if (price === null && deps.repos.priceBarRepo) price = candleClose(await deps.repos.priceBarRepo.barsOn(ticker, [day]), day)
  if (price === null) return null
  const { row, inserted } = await deps.repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: day, price, source: 'premarket' })
  return { row, storedNow: inserted }
}

/** The day's reference price as `storeReference` stores it; null when there is none. */
export async function referencePrice(deps: ReferencePriceDeps, ticker: string, day: ISODate): Promise<IbRefPriceRow | null> {
  return (await storeReference(deps, ticker, day))?.row ?? null
}
