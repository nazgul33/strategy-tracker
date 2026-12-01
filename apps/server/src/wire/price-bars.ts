import type { ISODate } from '@st/calendar'
import { fetchDailyBarsAndSplits } from '@st/market-data'
import { fetchIntradayBars } from '@st/market-data/intraday'
import type { getRepos } from '../db/repos'
import { collectBars, type CollectDeps } from '../market/price-bars'
import type { RecordSplits } from '../market/splits'
import type { PriceBarsDeps } from '../pipeline/price-bars'

/** The settings value `barTickers`: tickers joined by a comma. Missing or empty is no ticker. */
export function parseOwnerTickers(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((t) => t.trim().toUpperCase()).filter((t) => t !== '')
}

export interface PriceBarsWiring {
  repos: Pick<ReturnType<typeof getRepos>, 'priceBarRepo' | 'settingsRepo'>
  recordSplits: RecordSplits
  today: () => ISODate
  now?: () => Date
  fetchImpl?: typeof fetch
}

/** The candle job's dependencies: the collector over the real provider, the real repository and the owner's list read from the settings on every run. */
export function makePriceBarsDeps(w: PriceBarsWiring): PriceBarsDeps {
  const { priceBarRepo, settingsRepo } = w.repos
  const collectDeps: CollectDeps = {
    fetchIntraday: (ticker, size, range) => fetchIntradayBars(ticker, size, range, w.fetchImpl),
    fetchDailySplits: async (ticker, from, to) => (await fetchDailyBarsAndSplits(ticker, from, to, w.fetchImpl)).splits,
    recordSplits: w.recordSplits,
    repos: { priceBarRepo },
    now: w.now ?? (() => new Date()),
    today: w.today,
  }
  return {
    repo: priceBarRepo,
    collect: (ticker, size, range) => collectBars(ticker, size, range, collectDeps),
    ownerTickers: async () => parseOwnerTickers((await settingsRepo.getAll()).barTickers),
    settings: settingsRepo,
  }
}
