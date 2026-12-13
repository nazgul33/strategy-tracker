import { addDays, type ISODate } from '@st/calendar'
import { fetchDailyBarsAndSplits } from '@st/market-data'
import { fetchIntradayBars } from '@st/market-data/intraday'
import type { getRepos } from '../db/repos'
import type { SettingsRepo } from '../db/repos-settings'
import { ownerBarTickers } from '../domain/bar-tickers'
import { isOpen, recordedBy, tradingDaysBetween } from '../domain/split-calendar'
import type { CalendarFactor } from '../market/price-bar-terms'
import { collectBars, type CollectDeps } from '../market/price-bars'
import type { RecordSplits } from '../market/splits'
import type { PriceBarsDeps } from '../pipeline/price-bars'

export interface PriceBarsWiring {
  repos: Pick<ReturnType<typeof getRepos>, 'priceBarRepo' | 'splitCalendarRepo' | 'priceSplitRepo'> & { settingsRepo: Pick<SettingsRepo, 'getAll' | 'set'> }
  recordSplits: RecordSplits
  today: () => ISODate
  now?: () => Date
  fetchImpl?: typeof fetch
}

// An entry is looked for from 60 trading days before today (the provider's 30-minute candles reach no further) to 3 trading days
// after it (a split announced ahead that the provider has already applied); the calendar days are the cheap cut before the count.
const BACK_TRADING_DAYS = -60
const AHEAD_TRADING_DAYS = 3

/** The calendar entries of a ticker the collector looks for in its candles: see `CollectDeps.calendarFactors`. */
export function calendarFactorsOf(repos: Pick<PriceBarsWiring['repos'], 'splitCalendarRepo' | 'priceSplitRepo'>): CollectDeps['calendarFactors'] {
  return async (ticker, today) => {
    const [entries, splits] = await Promise.all([repos.splitCalendarRepo.listForTicker(ticker), repos.priceSplitRepo.listForTicker(ticker)])
    const from = addDays(today, -120)
    const to = addDays(today, 10)
    const out: CalendarFactor[] = []
    for (const e of entries) {
      const { numerator: n, denominator: d } = e
      // a ratio at least 3% from 1: |d - n| * 100 >= 3 * n
      if (n === null || d === null || Math.abs(d - n) * 100 < 3 * n) continue
      if (!isOpen(e) || e.effectiveOn < from || e.effectiveOn > to || recordedBy(e, splits) !== null) continue
      const ahead = tradingDaysBetween(today, e.effectiveOn)
      if (ahead < BACK_TRADING_DAYS || ahead > AHEAD_TRADING_DAYS) continue
      out.push({ effectiveOn: e.effectiveOn, numerator: n, denominator: d, firstSeenAtMs: e.firstSeenAt })
    }
    return out.sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
  }
}

/** The candle job's dependencies: the collector over the real provider, the real repository and the owner's list read from the settings on every run (a stored value that is not a list counts as none and is logged). */
export function makePriceBarsDeps(w: PriceBarsWiring): PriceBarsDeps {
  const { priceBarRepo, settingsRepo } = w.repos
  const collectDeps: CollectDeps = {
    calendarFactors: calendarFactorsOf(w.repos),
    providerSplits: (ticker) => w.repos.priceSplitRepo.listForTicker(ticker),
    fetchIntraday: (ticker, size, range) => fetchIntradayBars(ticker, size, range, w.fetchImpl),
    fetchDaily: async (ticker, from, to) => {
      return { splits: (await fetchDailyBarsAndSplits(ticker, from, to, w.fetchImpl)).splits }
    },
    recordSplits: w.recordSplits,
    repos: { priceBarRepo },
    now: w.now ?? (() => new Date()),
    today: w.today,
  }
  return {
    repo: priceBarRepo,
    calendarFactors: collectDeps.calendarFactors,
    collect: (ticker, size, range, onGained) => collectBars(ticker, size, range, onGained ? { ...collectDeps, onGained } : collectDeps),
    ownerTickers: () => ownerBarTickers(settingsRepo),
    settings: settingsRepo,
  }
}
