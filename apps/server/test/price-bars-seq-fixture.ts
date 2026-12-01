import { spyOn } from 'bun:test'
import { isTradingDay, nextTradingDay, prevTradingDay, type ISODate } from '@st/calendar'
import type { SplitEvent } from '@st/market-data'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import { collectBars, type CollectDeps, type CollectRange } from '../src/market/price-bars'
import type { RecordSplits } from '../src/market/splits'
import { todayEt } from '../src/wire/deps'
import { setup as setupJob } from './price-bars-job-fixture'

// A scripted provider behind the real job (`runPriceBars`) and the real collector (`collectBars`), over the repository fakes:
// the sequences of the whole-branch review, run by run. The provider has a 2-for-1 split dated `split`: the candles of the days
// before it are traded at WHOLE and served at HALF once it has "adjusted" them (`adjustAt`), the others are at HALF. It
// lists the split in its answers only while `reports` is true and the split is inside what the request asks for.
export const WHOLE = 200_000n
export const HALF = 100_000n
export const TICKER = 'AAA'
export const RUNS = ['04:33', '08:03', '10:03', '16:33']

const offset = (date: ISODate): number => (date >= '2027-03-14' && date < '2027-11-07' ? 4 : 5) // New York's UTC offset
export const nyInstant = (date: ISODate, hhmm: string): Date => new Date(`${date}T${hhmm}:00-0${offset(date)}:00`)

export const tradingDays = (from: ISODate, to: ISODate): ISODate[] => {
  const days: ISODate[] = []
  for (let d = isTradingDay(from) ? from : nextTradingDay(from); d <= to; d = nextTradingDay(d)) days.push(d)
  return days
}
export const dayAfter = (date: ISODate, n: number): ISODate => {
  let d = date
  for (let i = 0; i < Math.abs(n); i++) d = n > 0 ? nextTradingDay(d) : prevTradingDay(d)
  return d
}

export async function sequence(o: { split: ISODate; adjustAt: Date | null; before?: number; owner?: string[] }) {
  const t = await setupJob({ owner: o.owner ?? [TICKER], now: nyInstant(dayAfter(o.split, -(o.before ?? 6)), '04:33') })
  const provider = { adjustAt: o.adjustAt, reports: false, histStart: dayAfter(o.split, -12), calls: [] as string[] }
  const today = () => todayEt(t.clock.now)
  const price = (date: ISODate): bigint => {
    const adjusted = provider.adjustAt !== null && t.clock.now >= provider.adjustAt
    return date < o.split && !adjusted ? WHOLE : HALF
  }
  const bar = (date: ISODate, size: BarSize, i: number): IntradayBar => {
    const step = size === '30m' ? 1800 : 3600
    const startAt = nyInstant(date, '09:30').getTime() / 1000 + i * step
    const close = price(date)
    return { startAt, endAt: Math.min(startAt + step, nyInstant(date, '16:00').getTime() / 1000), tradeDate: date, session: 'regular', open: close, high: close, low: close, close, volume: 1_000n }
  }
  const daysOf = (range: CollectRange): ISODate[] => {
    const all = tradingDays(provider.histStart, today())
    return range === '730d' ? all : all.slice(-(range === '5d' ? 5 : 60))
  }
  const split = (inside: boolean): SplitEvent[] => (provider.reports && inside ? [{ date: o.split, numerator: 2, denominator: 1 }] : [])

  const deps: CollectDeps = {
    calendarFactors: async () => [],
    fetchIntraday: async (ticker, size, range) => {
      provider.calls.push(`${size} ${range}`)
      const days = daysOf(range)
      return { bars: days.flatMap((d) => Array.from({ length: size === '30m' ? 13 : 7 }, (_, i) => bar(d, size, i))), splits: split(days[0]! <= o.split) }
    },
    fetchDaily: async (ticker, from, to) => {
      provider.calls.push(`daily ${from}`)
      return { bars: tradingDays(from < provider.histStart ? provider.histStart : from, to).map((date) => ({ date, close: price(date) })), splits: split(from <= o.split && o.split <= to) }
    },
    recordSplits: (async (ticker, reported) => {
      let recorded = 0
      for (const s of reported) {
        if ((await t.bars.priceSplitRepo.record({ ticker, effectiveOn: s.date, numerator: s.numerator, denominator: s.denominator }, [], null)) !== 'exists') recorded++
      }
      return { recorded, pending: 0 }
    }) as RecordSplits,
    repos: { priceBarRepo: t.bars.priceBarRepo },
    now: () => t.clock.now,
    today,
  }
  t.priceBars.collect = (ticker, size, range) => collectBars(ticker, size, range, deps)

  const warnings: string[] = []
  // one run of the job at a New York time of a day; the collector's warnings are kept
  const runAt = async (date: ISODate, hhmm: string) => {
    t.clock.now = nyInstant(date, hhmm)
    const spy = spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args.join(' ')) })
    try {
      const result = await t.run()
      if (typeof result === 'string') throw new Error(`the job answered ${result}`)
      return result.outcomes[TICKER]
    } finally {
      spy.mockRestore()
    }
  }
  const runDay = async (date: ISODate, times: string[] = RUNS) => {
    const out: (string | undefined)[] = []
    for (const time of times) out.push(await runAt(date, time))
    return out
  }
  const runDays = async (from: ISODate, to: ISODate, times: string[] = RUNS) => {
    for (const d of tradingDays(from, to)) await runDay(d, times)
  }
  const rows = (size: BarSize = '30m') => t.bars.rows.filter((r) => r.ticker === TICKER && r.barSize === size)
  const state = async () => (await t.bars.priceBarRepo.tickers.get(TICKER))
  // the owner's "Start again" on a day (the route passes the day of the request)
  const restart = (date: ISODate) => t.bars.priceBarRepo.restart(TICKER, date)
  return { ...t, provider, warnings, runAt, runDay, runDays, rows, state, restart, today, split: o.split }
}
export type Sequence = Awaited<ReturnType<typeof sequence>>
