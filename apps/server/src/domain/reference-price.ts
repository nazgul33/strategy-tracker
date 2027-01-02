import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { PriceOfToday } from '@st/market-data'
import { etTime } from './ny-time'
import type { DayBar, PriceBarRepo, PriceSplitRepo } from './repo-types'
import { oldTermsOf } from './split-jump'
import type { IbRefPriceRepo, IbRefPriceRow } from './ib/repo-types'

export interface ReferencePriceDeps {
  repos: { ibRefPriceRepo: IbRefPriceRepo; priceBarRepo?: Pick<PriceBarRepo, 'barsOn'> }
  fetchPriceOfToday?: (ticker: string, date: ISODate) => Promise<PriceOfToday | null>
  /** Epoch seconds by which a stored candle must have ended; the real clock when absent. */
  at?: number
}

const CANDLE_START = '04:00'
const CANDLE_SECONDS = 1800

/** The close of the day's stored 30-minute candle that starts at 04:00 New York (session `pre`), when it is above 0. */
export function candleClose(bars: readonly DayBar[], day: ISODate): bigint | null {
  const bar = bars.find((b) => b.tradeDate === day && b.session === 'pre' && etTime(new Date(b.startAt * 1000)) === CANDLE_START)
  return bar && bar.close > 0n ? bar.close : null
}

/** The close of the day's newest `pre` or `regular` 30-minute candle that ended by `at` and closed above 0, stamped with its end. */
export function candlePriceOfToday(bars: readonly DayBar[], day: ISODate, at: number): PriceOfToday | null {
  let newest: DayBar | null = null
  for (const b of bars) {
    if (b.tradeDate !== day || b.session === 'post' || b.close <= 0n || b.startAt + CANDLE_SECONDS > at) continue
    if (newest === null || b.startAt > newest.startAt) newest = b
  }
  if (newest === null || newest.session === 'post') return null
  return { price: newest.close, at: newest.startAt + CANDLE_SECONDS, session: newest.session }
}

/** What `dropOldTermsPrice` reads and writes. */
export interface PriceTermsRepos {
  priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
  priceHistoryRepo: { listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint }[]> }
  ibRefPriceRepo: Pick<IbRefPriceRepo, 'get' | 'remove'>
}

/**
 * Once a split of `day` is recorded, and at a later look that finds the price blocking a run: removes the day's stored price when it is from before it (`oldTermsOf`), or, with `amended` (the record
 * changed a ratio), whatever it is: it was stored or kept under the other ratio. The next look asks for a new one. Never rejects: what follows a
 * split must go on, and a price that stays blocks the runs that count the split, but for one between close ratios (`misfitOf`).
 */
export async function dropOldTermsPrice(repos: PriceTermsRepos, ticker: string, day: ISODate, amended = false): Promise<void> {
  try {
    if (!amended) {
      const stored = await repos.ibRefPriceRepo.get(ticker, day)
      if (stored === null) return
      const [splits, closes] = await Promise.all([
        repos.priceSplitRepo.listForTicker(ticker), repos.priceHistoryRepo.listForTicker(ticker, prevTradingDay(day)),
      ])
      if (oldTermsOf({ day, price: stored.price, closes, splits }) === null) return
    }
    await repos.ibRefPriceRepo.remove(ticker, day)
  } catch (e) {
    console.warn('[splits] the stored price of the split day could not be dropped:', { ticker, day }, String(e))
  }
}

/**
 * The stored reference price of the ticker and day (`storedNow` false, nothing asked), else the provider's price of today when one above 0
 * is fetched, else the newest finished candle of the day (`candlePriceOfToday`), stored with its moment as `premarket` or `regular` by its
 * session (`storedNow`: this call's insert wrote the row, not another writer's). With neither nothing is stored and the answer is null: the
 * last close is never a day's reference price. A fetch that throws counts as no price and is logged; the candles are read only when the
 * fetch gave no price.
 */
export async function storeReference(
  deps: ReferencePriceDeps, ticker: string, day: ISODate,
): Promise<{ row: IbRefPriceRow; storedNow: boolean } | null> {
  const stored = await deps.repos.ibRefPriceRepo.get(ticker, day)
  if (stored) return { row: stored, storedNow: false }
  let found: PriceOfToday | null = null
  try {
    const fetched = (await deps.fetchPriceOfToday?.(ticker, day)) ?? null
    found = fetched !== null && fetched.price > 0n ? fetched : null
  } catch (e) {
    console.error('price of today fetch failed:', ticker, String(e))
  }
  if (found === null && deps.repos.priceBarRepo) {
    found = candlePriceOfToday(await deps.repos.priceBarRepo.barsOn(ticker, [day]), day, deps.at ?? Math.floor(Date.now() / 1000))
  }
  if (found === null) return null
  const source = found.session === 'pre' ? 'premarket' : 'regular'
  const { row, inserted } = await deps.repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: day, price: found.price, source, pricedAt: found.at })
  return { row, storedNow: inserted }
}
