import { dayInfo } from '@st/calendar'
import type { BarSize } from '@st/market-data/intraday'
import type { PriceBarRepo } from '../domain/repo-types'
import type { CollectOutcome, CollectRange } from '../market/price-bars'
import { liveTickers } from './close-catchup'
import type { DayDeps } from './day'
import { nyNow } from './evening-closes'

export interface PriceBarsDeps {
  collect: (ticker: string, size: BarSize, range: CollectRange) => Promise<CollectOutcome>
  repo: PriceBarRepo
  /** The owner's list (settings key `barTickers`); a throw counts as an empty list. */
  ownerTickers: () => Promise<string[]>
}

export interface PriceBarsCounts {
  tickers: number
  stored: number
  failed: number
  held: number
  backfilled: number
  /** the 30-minute outcome of each ticker */
  outcomes: Record<string, CollectOutcome>
}

export type PriceBarsResult = 'closed' | 'busy' | 'off' | PriceBarsCounts

/** No backfill in a run that starts before this New York wall time, so that the mornings' order jobs never share the provider with one. */
export const BACKFILL_FROM = '08:00'
export const BACKFILLS_PER_RUN = 2
const STALE_AFTER_MS = 5 * 24 * 3600 * 1000
const HELD: readonly CollectOutcome[] = ['split-pending', 'splits-changed', 'terms-changed']

let running = false
let last: { at: Date; result: PriceBarsCounts } | null = null

/** True while a run is going; tests read it to see that a run, however it ended, let go of it. */
export const priceBarsRunning = (): boolean => running

/** The newest run that got as far as the tickers, with its start; null before the first one. */
export const lastPriceBarsResult = (): { at: Date; result: PriceBarsCounts } | null => last

interface RunState {
  priceBars: PriceBarsDeps
  at: Date
  mayBackfill: boolean
  backfilled: number
}

const upper = (t: string): string => String(t).trim().toUpperCase()

async function tickerList(deps: DayDeps, priceBars: PriceBarsDeps): Promise<{ ticker: string; source: 'run' | 'owner' }[]> {
  const out: { ticker: string; source: 'run' | 'owner' }[] = []
  const seen = new Set<string>()
  const add = (raw: string, source: 'run' | 'owner') => {
    const ticker = upper(raw)
    if (ticker === '' || seen.has(ticker)) return
    seen.add(ticker)
    out.push({ ticker, source })
  }
  for (const t of await liveTickers(deps, 'price bars')) add(t, 'run')
  try {
    for (const t of await priceBars.ownerTickers()) add(t, 'owner')
  } catch (e) {
    console.error('[price-bars] owner list failed:', String(e))
  }
  return out
}

/**
 * One ticker: the 30-minute fetch (`60d` as a backfill when the ticker has none yet or its newest candle is more than 5 days
 * old and a backfill is allowed, else `5d`), then the 1-hour backfill once. A backfill is marked only after `stored`, and a
 * ticker whose 30-minute fetch did not store gets no 1-hour request. Its 30-minute and 1-hour backfills count as one of the two.
 */
async function serveTicker(ticker: string, source: 'run' | 'owner', run: RunState): Promise<CollectOutcome> {
  const { collect, repo } = run.priceBars
  await repo.tickers.ensure(ticker, source)
  const state = await repo.tickers.get(ticker)
  const newest = await repo.newestStart(ticker, '30m')
  const stale = state?.backfilled30m !== true || newest === null || newest * 1000 < run.at.getTime() - STALE_AFTER_MS

  let counted = false
  const mayBackfill = () => run.mayBackfill && (counted || run.backfilled < BACKFILLS_PER_RUN)
  const count = () => {
    if (!counted) run.backfilled++
    counted = true
  }

  const backfill = stale && mayBackfill()
  const outcome = await collect(ticker, '30m', backfill ? '60d' : '5d')
  if (backfill && outcome === 'stored') {
    count()
    await repo.tickers.markBackfilled(ticker, '30m')
  }
  if (outcome === 'stored' && state?.backfilled1h !== true && mayBackfill()) {
    if ((await collect(ticker, '1h', '730d')) === 'stored') {
      count()
      await repo.tickers.markBackfilled(ticker, '1h')
    }
  }
  return outcome
}

/**
 * Collects the candles of every live ticker (active and paused runs of all three strategies) and of the owner's list, in that
 * order, one request at a time. Silent: no message, no run lock, no change to any run or order. Never throws; a ticker that
 * goes wrong is logged and counted as failed, and the others go on. One run at a time: a call while one is going answers
 * 'busy'. The crons call it at 34 minutes of the trading day; nothing runs at start-up.
 */
export async function runPriceBars(deps: DayDeps): Promise<PriceBarsResult> {
  const priceBars = deps.priceBars
  if (!priceBars) return 'off'
  if (running) return 'busy'
  running = true
  const outcomes: Record<string, CollectOutcome> = {}
  const run: RunState = { priceBars, at: new Date(), mayBackfill: false, backfilled: 0 }
  const summary = (): PriceBarsCounts => {
    const all = Object.values(outcomes)
    return {
      tickers: all.length,
      stored: all.filter((o) => o === 'stored').length,
      failed: all.filter((o) => o === 'failed').length,
      held: all.filter((o) => HELD.includes(o)).length,
      backfilled: run.backfilled,
      outcomes,
    }
  }
  try {
    const { at, today, time } = nyNow(deps)
    if (!dayInfo(today).open) return 'closed'
    run.at = at
    run.mayBackfill = time >= BACKFILL_FROM

    for (const { ticker, source } of await tickerList(deps, priceBars)) {
      try {
        outcomes[ticker] = await serveTicker(ticker, source, run)
      } catch (e) {
        outcomes[ticker] = 'failed'
        console.error('[price-bars] ticker failed:', ticker, String(e))
      }
    }
    const result = summary()
    last = { at, result }
    return result
  } catch (e) {
    console.error('[price-bars] run failed:', String(e))
    return summary()
  } finally {
    running = false
  }
}
