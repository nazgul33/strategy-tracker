import { spyOn } from 'bun:test'
import type { ISODate } from '@st/calendar'
import type { SplitEvent } from '@st/market-data'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import { collectBars, type CollectDeps } from '../src/market/price-bars'
import type { CalendarFactor } from '../src/market/price-bar-terms'
import type { RecordSplits } from '../src/market/splits'
import { makePriceBarFakes } from './price-bar-fakes'

// Shared by the price-bars-*.test.ts files: collectBars over the price bar fake and a fake split recorder that writes
// through the price split fake, so that recording a provider's split adjusts the fake candles as the real repository does.
export const TICKER = 'AAA'
export const TODAY = '2026-12-16' // a Wednesday
export const SPLIT_DAY = '2026-12-15'
export const AFTER_CLOSE = new Date('2026-12-16T21:30:00Z') // 16:30 New York: every regular candle of the day is over
export const TWO_FOR_ONE: SplitEvent = { date: SPLIT_DAY, numerator: 2, denominator: 1 }

export function setup(opts: { now?: Date; today?: string } = {}) {
  const f = makePriceBarFakes()
  const clock = { now: opts.now ?? AFTER_CLOSE, today: opts.today ?? TODAY }
  const events: string[] = []
  // what the provider answers to the intraday request, and what runs before it answers (a split recorded "meanwhile")
  const intraday = { bars: [] as IntradayBar[], splits: [] as SplitEvent[], calls: [] as [string, BarSize, string][], meanwhile: null as null | (() => Promise<void>), fail: null as Error | null }
  // what the provider answers to the daily request: its bars (closes by date), the splits it reports, and a failure
  const daily = { bars: [] as { date: ISODate; close: bigint }[], splits: [] as SplitEvent[], calls: [] as [string, string, string][], fail: null as Error | null }
  // 'record' writes each reported split; 'pending' records none and counts every one as pending
  const recorder = { mode: 'record' as 'record' | 'pending', calls: [] as SplitEvent[][] }

  const recordSplits: RecordSplits = async (ticker, reported) => {
    events.push('record')
    recorder.calls.push([...reported])
    if (recorder.mode === 'pending') return { recorded: 0, pending: reported.length }
    let recorded = 0
    for (const s of reported) {
      const outcome = await f.priceSplitRepo.record({ ticker, effectiveOn: s.date, numerator: s.numerator, denominator: s.denominator }, [], null)
      if (outcome !== 'exists') recorded++
    }
    return { recorded, pending: 0 }
  }
  const store = f.priceBarRepo.store
  f.priceBarRepo.store = async (...args) => { events.push('store'); return store(...args) }

  // the calendar entries the collector looks for: none unless a test sets them
  const calendar = { factors: [] as CalendarFactor[], calls: [] as [string, ISODate][] }

  const deps: CollectDeps = {
    calendarFactors: async (ticker, today) => {
      calendar.calls.push([ticker, today])
      return calendar.factors
    },
    fetchIntraday: async (ticker, size, range) => {
      events.push('fetch')
      intraday.calls.push([ticker, size, range])
      if (intraday.fail) throw intraday.fail
      const meanwhile = intraday.meanwhile
      intraday.meanwhile = null
      await meanwhile?.()
      return { bars: intraday.bars, splits: intraday.splits }
    },
    fetchDaily: async (ticker, from, to) => {
      events.push('daily')
      daily.calls.push([ticker, from, to])
      if (daily.fail) throw daily.fail
      return { bars: daily.bars, splits: daily.splits }
    },
    recordSplits,
    repos: { priceBarRepo: f.priceBarRepo },
    now: () => clock.now,
    today: () => clock.today,
  }
  // the collector's `console.warn` lines (a hold, a revision) are kept in `warnings` and not printed
  const warnings: string[] = []
  const collect = async (size: BarSize = '30m', range: '5d' | '60d' | '730d' = '5d') => {
    const spy = spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args.join(' ')) })
    try {
      return await collectBars(TICKER, size, range, deps)
    } finally {
      spy.mockRestore()
    }
  }
  const stored = (size: BarSize = '30m') => f.rows.filter((r) => r.barSize === size).sort((a, b) => a.startAt - b.startAt)
  const closes = (size: BarSize = '30m') => stored(size).map((r) => r.close)
  // candles that are stored already, as an earlier run left them
  const seed = (bars: IntradayBar[], size: BarSize = '30m') => { for (const b of bars) f.rows.push({ ...b, ticker: TICKER, barSize: size }) }
  return { f, clock, events, intraday, daily, recorder, calendar, deps, collect, warnings, stored, closes, seed }
}
