import { addDays, prevTradingDay, type ISODate } from '@st/calendar'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { simBarTickers } from '../domain/bar-tickers'
import type { DayDeps } from './day'
import { nyNow } from './evening-closes'
import { tickerList } from './price-bars'

/** How many days back the sweep asks, from today: about three months of each ticker's splits. */
export const SWEEP_DAYS = 92

export interface SplitSweepDeps {
  fetchBars: (ticker: string, from: ISODate, to: ISODate) => Promise<{ bars: OHLCBar[]; splits: SplitEvent[] }>
}

export type SplitSweepResult = 'off' | 'busy' | { tickers: number; recorded: number; pending: number; failed: number }

let running = false

/** The tickers of the live runs, the owner's and the simulations' lists, then every ticker with a pending split that is not among them. */
async function sweepTickers(deps: DayDeps, today: ISODate): Promise<string[]> {
  const priceBars = deps.priceBars
  const list = await tickerList(
    deps,
    priceBars ? priceBars.ownerTickers : async () => [],
    priceBars ? () => simBarTickers(priceBars.repo, today) : async () => [],
    'split sweep',
  )
  const out = list.tickers.map((x) => x.ticker)
  try {
    for (const raw of await deps.repos.priceSplitPendingRepo.tickers()) {
      const ticker = String(raw).trim().toUpperCase()
      if (ticker !== '' && !out.includes(ticker)) out.push(ticker)
    }
  } catch (e) {
    console.error('[splits] sweep: the pending tickers could not be read:', String(e))
  }
  return out
}

/**
 * The daily sweep: asks the provider, once a day, for the last three months of every ticker the app follows and hands what it reports
 * to the recorder with every pending row due, so that a split the hourly path missed (a ticker no price request touched, a row that
 * waited) is recorded or dropped. The tickers are the live, owner and simulation lists (`tickerList`; none when `deps.priceBars` is
 * absent), then every pending ticker not among them. Each is asked for `today - SWEEP_DAYS` through the last finished day; the bars are
 * not stored. A ticker that throws is logged and counted as failed, and the others go on. 'off' without `deps.splitSweep` or
 * `deps.recordSplits`; 'busy' while a sweep runs. Ends with one `[splits] sweep:` line. Never throws.
 */
export async function sweepSplits(deps: DayDeps): Promise<SplitSweepResult> {
  const sweep = deps.splitSweep
  const record = deps.recordSplits
  if (!sweep || !record) return 'off'
  if (running) return 'busy'
  running = true
  const counts = { tickers: 0, recorded: 0, pending: 0, failed: 0 }
  try {
    const { today } = nyNow(deps)
    const from = addDays(today, -SWEEP_DAYS)
    const to = prevTradingDay(today)
    const tickers = await sweepTickers(deps, today)
    counts.tickers = tickers.length
    for (const ticker of tickers) {
      try {
        const answer = await sweep.fetchBars(ticker, from, to)
        const res = await record(ticker, answer.splits, { retryAll: true })
        counts.recorded += res.recorded
        counts.pending += res.pending
      } catch (e) {
        counts.failed++
        console.error(`[splits] sweep: ${ticker} failed:`, String(e))
      }
    }
  } catch (e) {
    console.error('[splits] sweep failed:', String(e))
  } finally {
    running = false
  }
  console.log(`[splits] sweep: ${counts.tickers} tickers, ${counts.recorded} recorded, ${counts.pending} pending, ${counts.failed} failed`)
  return counts
}
