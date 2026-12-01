import type { ISODate } from '@st/calendar'
import type { CollectOutcome, CollectRange } from '../src/market/price-bars'
import { runPriceBars, type PriceBarsDeps } from '../src/pipeline/price-bars'
import type { BarSize } from '@st/market-data/intraday'
import { makePriceBarFakes } from './price-bar-fakes'
import { candle } from './price-bar-fixture'
import { setup as setupDay } from './vr-day-fixture'

export const WED = '2026-12-16'
export const at = (time: string, date = WED) => new Date(`${date}T${time}:00Z`) // winter: New York is UTC-5
export const NINE_03 = at('14:03')
export const FOUR_33 = at('09:33')
export const DAY = 24 * 3600 * 1000

type Call = [string, BarSize, CollectRange]

// The job over a scripted collector: it records each request and, as the real one does for a 'stored' answer, leaves a candle
// of the clock's moment behind, so that the next run finds the ticker's newest candle recent (`script.silent`: it leaves none,
// as the answer of a suspended ticker holds nothing new), and holds the ticker on `terms-changed`. The fake's marks are stamped by the same clock.
export async function setup(o: { now?: Date; mr?: string; vr?: string | null; owner?: string[] } = {}) {
  const day = await setupDay({}, { mr: o.mr, vr: o.vr === undefined ? null : o.vr })
  const clock = { now: o.now ?? NINE_03 }
  const bars = makePriceBarFakes(() => clock.now.getTime())
  day.deps.now = () => clock.now
  const calls: Call[] = []
  const script = {
    answers: new Map<string, CollectOutcome>(),
    throws: new Set<string>(),
    silent: new Set<string>(),
    gate: null as null | Promise<void>,
    /** the past days a ticker's stored 30-minute answer reports as gained (the real collector's `onGained`) */
    gained: new Map<string, ISODate[]>(),
  }
  const key = (t: string, s: BarSize, r: CollectRange) => `${t}:${s}:${r}`
  const owner = { list: o.owner ?? [], fail: false }
  const priceBars: PriceBarsDeps = {
    repo: bars.priceBarRepo,
    settings: day.f.repos.settingsRepo,
    ownerTickers: async () => {
      if (owner.fail) throw new Error('settings down')
      return owner.list
    },
    collect: async (ticker, size, range, onGained) => {
      calls.push([ticker, size, range])
      await script.gate
      if (script.throws.has(ticker)) throw new Error(`collect broke for ${ticker}`)
      const outcome = script.answers.get(key(ticker, size, range)) ?? script.answers.get(ticker) ?? 'stored'
      // the real collector holds the ticker when the terms changed
      if (outcome === 'terms-changed') await bars.priceBarRepo.tickers.hold(ticker)
      if (outcome === 'stored' && !script.silent.has(ticker)) bars.rows.push({ ...candle(WED, 0), startAt: Math.floor(clock.now.getTime() / 1000) - 1800, ticker, barSize: size })
      if (outcome === 'stored' && size === '30m' && script.gained.has(ticker)) onGained?.(ticker, script.gained.get(ticker)!)
      return outcome
    },
  }
  day.deps.priceBars = priceBars
  const run = () => runPriceBars(day.deps)
  const marks = async () => Object.fromEntries((await bars.priceBarRepo.status()).map((r) => [r.ticker, [r.backfilled30m, r.backfilled1h]]))
  const forTicker = (t: string) => calls.filter((c) => c[0] === t).map((c) => `${c[1]} ${c[2]}`)
  // a ticker as an earlier run left it: backfilled in both sizes, the 30-minute mark `markDays` old, its newest candle `newestDays` old (none: null)
  const seedTicker = async (ticker: string, markDays: number, newestDays: number | null) => {
    await bars.priceBarRepo.tickers.ensure(ticker, 'owner')
    await bars.priceBarRepo.tickers.markBackfilled(ticker, '30m')
    await bars.priceBarRepo.tickers.markBackfilled(ticker, '1h')
    bars.tickerRows.get(ticker)!.backfilled30mAt = clock.now.getTime() - markDays * DAY
    if (newestDays !== null) bars.rows.push({ ...candle(WED, 0), startAt: (clock.now.getTime() - newestDays * DAY) / 1000, ticker, barSize: '30m' })
  }
  const markOf = async (ticker: string) => (await bars.priceBarRepo.tickers.get(ticker))?.backfilled30mAt ?? null
  return { ...day, bars, clock, calls, script, owner, priceBars, run, marks, forTicker, key, seedTicker, markOf }
}

export const names = (n: number) => Array.from({ length: n }, (_, i) => `T${String(i + 1).padStart(2, '0')}`)

