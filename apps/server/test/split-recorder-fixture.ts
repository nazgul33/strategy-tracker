import { expect, spyOn } from 'bun:test'
import { isTradingDay, type ISODate } from '@st/calendar'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import type { NewPriceSplit } from '../src/domain/repo-types'
import { makeSplitRecorder, type RecordedContext } from '../src/market/splits'
import { day } from './bars-fakes'
import { makeFakes } from './http-fakes'

// Shared by the split-recorder*.test.ts files.
export const OLD = 200_000n // a stored close before the refresh
export const NEW = 100_000n // the same close in the provider's answer after a 2-for-1 split
export const SPLIT: SplitEvent = { date: '2026-12-15', numerator: 2, denominator: 1 }
export const AS_RECORDED: NewPriceSplit = { ticker: 'AAA', effectiveOn: '2026-12-15', numerator: 2, denominator: 1 }
export const bar = (date: string, close = NEW): OHLCBar => ({ date, open: close, high: close, low: close, close })

// Stores a close of OLD for AAA on every trading day of [from, to] and builds a recorder over a provider that answers
// with a bar of NEW for every trading day asked for.
// `now`: the recorder's clock in epoch ms (the pending rows' retry rule); the real clock without it.
export async function setup(opts: { from?: string; to?: string; today?: string; now?: number } = {}) {
  const f = makeFakes()
  const { from = '2026-12-01', to = '2026-12-15', today = '2026-12-16' } = opts
  for (let d = from; d <= to; d = day(d)) {
    if (isTradingDay(d)) await f.repos.priceHistoryRepo.upsertMany([{ ticker: 'AAA', tradeDate: d, close: OLD }])
  }
  const calls: [string, string, string][] = []
  // `closes`: the days whose refreshed close is not NEW; `missing`: days the answer leaves out; `extra`: bars answered
  // whatever the days asked for; `splits`: the split events the answer lists
  const provider = { fail: false, closes: {} as Record<string, bigint>, missing: new Set<string>(), extra: [] as OHLCBar[], splits: [] as SplitEvent[] }
  const fetchBars = async (ticker: string, first: string, last: string) => {
    calls.push([ticker, first, last])
    if (provider.fail) throw new Error('provider down')
    const bars: OHLCBar[] = []
    for (let d = first; d <= last; d = day(d)) if (isTradingDay(d) && !provider.missing.has(d)) bars.push(bar(d, provider.closes[d] ?? NEW))
    return { bars: [...bars, ...provider.extra], splits: provider.splits }
  }
  // every member the recorder asked `recordGroup` to write: the split day, the number of bars and the reference price handed in for it;
  // `groups` counts the `recordGroup` calls and keeps the `historyFrom` bound each was handed
  const written: { day: string; bars: number; ref: unknown }[] = []
  const groups = { calls: 0, from: [] as string[] }
  const write = f.repos.priceSplitRepo.recordGroup
  f.repos.priceSplitRepo.recordGroup = async (ticker, members, bars, refs, historyFrom) => {
    groups.calls++
    groups.from.push(historyFrom)
    for (const m of members) written.push({ day: m.effectiveOn, bars: bars.length, ref: refs.find((r) => r.tradeDate === m.effectiveOn) ?? null })
    return write(ticker, members, bars, refs, historyFrom)
  }
  const told: [NewPriceSplit, boolean][] = []
  const contexts: RecordedContext[] = []
  // `starts`: the IB cycle starts `cycleStarts` answers (`fail`: it rejects); `reads` counts its calls
  const cycles = { starts: [] as ISODate[], fail: false, reads: 0 }
  const record = makeSplitRecorder({
    fetchBars, repos: f.repos, today: () => today, now: opts.now === undefined ? undefined : () => new Date(opts.now!),
    cycleStarts: async () => {
      cycles.reads++
      if (cycles.fail) throw new Error('cycles down')
      return cycles.starts
    },
    onRecorded: async (split, ctx) => { told.push([split, ctx.replacedOwner]); contexts.push(ctx) },
  })
  const closes = async () => Object.fromEntries((await f.repos.priceHistoryRepo.listForTicker('AAA')).map((r) => [r.tradeDate, r.close]))
  return { f, calls, provider, fetchBars, written, groups, told, contexts, cycles, record, closes, today }
}

// The recorder logs what it could not do and warns about a refresh with holes; the lines are expected here and kept off
// the test output. `logged` counts the error lines, `warned` holds the warnings.
export async function quietly<T>(run: () => Promise<T>): Promise<{ out: T; logged: number; warned: string[] }> {
  const error = spyOn(console, 'error').mockImplementation(() => {})
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const out = await run()
    return { out, logged: error.mock.calls.length, warned: warn.mock.calls.map((c) => c.join(' ')) }
  } finally { error.mockRestore(); warn.mockRestore() }
}
