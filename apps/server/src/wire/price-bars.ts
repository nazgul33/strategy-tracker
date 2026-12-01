import type { ISODate } from '@st/calendar'
import { fetchDailyBarsAndSplits } from '@st/market-data'
import { fetchIntradayBars } from '@st/market-data/intraday'
import type { getRepos } from '../db/repos'
import { ownerBarTickers } from '../domain/bar-tickers'
import { collectBars, type CollectDeps } from '../market/price-bars'
import type { RecordSplits } from '../market/splits'
import type { PriceBarsDeps } from '../pipeline/price-bars'

export interface PriceBarsWiring {
  repos: Pick<ReturnType<typeof getRepos>, 'priceBarRepo' | 'settingsRepo'>
  recordSplits: RecordSplits
  today: () => ISODate
  now?: () => Date
  fetchImpl?: typeof fetch
}

/** The candle job's dependencies: the collector over the real provider, the real repository and the owner's list read from the settings on every run (a stored value that is not a list counts as none and is logged). */
export function makePriceBarsDeps(w: PriceBarsWiring): PriceBarsDeps {
  const { priceBarRepo, settingsRepo } = w.repos
  const collectDeps: CollectDeps = {
    fetchIntraday: (ticker, size, range) => fetchIntradayBars(ticker, size, range, w.fetchImpl),
    fetchDaily: async (ticker, from, to) => {
      const daily = await fetchDailyBarsAndSplits(ticker, from, to, w.fetchImpl)
      return { bars: daily.bars.map((b) => ({ date: b.date, close: b.close })), splits: daily.splits }
    },
    recordSplits: w.recordSplits,
    repos: { priceBarRepo },
    now: w.now ?? (() => new Date()),
    today: w.today,
  }
  return {
    repo: priceBarRepo,
    collect: (ticker, size, range) => collectBars(ticker, size, range, collectDeps),
    ownerTickers: () => ownerBarTickers(settingsRepo),
    settings: settingsRepo,
  }
}
