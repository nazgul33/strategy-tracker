import type { ISODate } from '@st/core'
import type { IbRefPriceRepo, IbRefPriceRow } from './repo-types'

export interface ReferencePriceDeps {
  repos: { ibRefPriceRepo: IbRefPriceRepo }
  fetchPreMarketPrice?: (ticker: string, date: ISODate) => Promise<bigint | null>
}

/**
 * The stored reference price of the ticker and day, or the one stored now: the pre-market price when one above 0 is fetched, else the
 * last close given (source `last-close`). With no last close and no pre-market price nothing is stored and the answer is null.
 * A fetch that throws counts as no price and is logged.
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
  if (price === null && lastClose === null) return null
  return deps.repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: day, price: price ?? lastClose!, source: price === null ? 'last-close' : 'premarket' })
}
