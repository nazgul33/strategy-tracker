import { spyOn } from 'bun:test'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { makeSplitRecorder } from '../src/market/splits'
import { nyInstant } from '../src/sim/ib-sim-prices'
import type { DayDeps } from '../src/pipeline/day'
import { makeFakes } from './http-fakes'

export type Fakes = ReturnType<typeof makeFakes>

export const IB_TODAY = '2026-12-08'
export const IB_PREV = '2026-12-07'

/** The fetched price of `day` as the fixtures' provider answers it: stamped 04:30 New York, in the pre-market. */
export const priceOfToday = (price: bigint, day: string = IB_TODAY) => ({ price, at: nyInstant(day, '04:30'), session: 'pre' as const })

interface Opts {
  ticker?: string
  name?: string
  /** What the pre-market fetch does: a price, null, a throw, or no fetch wired at all. */
  premarket?: bigint | null | 'throw' | 'absent'
  /** What the last-close fetch answers; a throw makes it reject. By default it agrees with the close stored for IB_PREV, and answers 100_000n when none is. */
  close?: { date: string; close: bigint } | 'throw'
  /** The split events the last-close fetch reports with its close. */
  splits?: SplitEvent[]
  /** The bars the split recorder's refresh of the stored prices is answered with. */
  refreshed?: OHLCBar[]
  runs?: 0 | 1
}

export const ibRunInput = (ticker: string, name: string, startDate = IB_PREV) =>
  ({ ...defaultIbSettings(ticker, 200_000), splits: 20 as const, ticker, name, costPpm: 0, startDate })

export async function ibDaySetup(over: Partial<DayDeps> = {}, o: Opts = {}) {
  const f = makeFakes()
  const ticker = o.ticker ?? 'TQQQ'
  const runId = o.runs === 0 ? 0 : await f.repos.ibRunRepo.create(ibRunInput(ticker, o.name ?? 'Tq'))
  const sent: string[] = []
  /** What each entry of `sent` was sent with as the third argument: `undefined` when there was none (`broadcastNotice` passes `extra` with the last chunk only: `broadcast.test.ts`). */
  const sentExtras: (Record<string, unknown> | undefined)[] = []
  const fetched: string[] = []
  const preCalls: [string, string][] = []
  const premarket = o.premarket === undefined ? 101_000n : o.premarket
  const deps: DayDeps = {
    today: () => IB_TODAY,
    // Without a clock the time of day is the real one, and the order day moves to the next trading day once it is past the close.
    now: () => new Date(nyInstant(deps.today(), '04:30') * 1000),
    fetchLastClose: async (tk) => {
      fetched.push(tk)
      if (o.close === 'throw') throw new Error('close down')
      const stored = (await f.repos.priceHistoryRepo.listForTicker(tk)).find((r) => r.tradeDate === IB_PREV)
      return { ...(o.close ?? { date: IB_PREV, close: stored?.close ?? 100_000n }), ...(o.splits ? { splits: o.splits } : {}) }
    },
    crossCheck: async () => ({ agree: true }),
    send: async (_c, text, extra) => { sent.push(text); sentExtras.push(extra) },
    allowedChatIds: ['c1'],
    repos: f.repos,
    params: () => DEFAULT_MR_PARAMS,
    digestLang: 'en',
    persistClose: async (tk, d, c) => { await f.repos.priceHistoryRepo.upsertMany([{ ticker: tk, tradeDate: d, close: c }]) },
    recordSplits: makeSplitRecorder({ cycleStarts: async () => [], fetchBars: async () => ({ bars: o.refreshed ?? [], splits: [] }), repos: f.repos, today: () => deps.today() }),
    ...(premarket === 'absent' ? {} : {
      fetchPriceOfToday: async (tk: string, d: string) => {
        preCalls.push([tk, d])
        if (premarket === 'throw') throw new Error('pre-market down')
        return premarket === null ? null : priceOfToday(premarket, d)
      },
    }),
    ...over,
  }
  return { f, deps, sent, sentExtras, fetched, preCalls, runId, ticker }
}

export const addIbRun = (f: Fakes, ticker: string, name: string, startDate = IB_PREV) => f.repos.ibRunRepo.create(ibRunInput(ticker, name, startDate))
export const ibFill = (f: Fakes, runId: number, side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string) =>
  f.repos.ibFillRepo.insert({ runId, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
export const seedCloses = (f: Fakes, ticker: string, rows: [string, bigint][]) =>
  f.repos.priceHistoryRepo.upsertMany(rows.map(([tradeDate, close]) => ({ ticker, tradeDate, close })))
/** The day's stored reference price; at the last close the orders are those worked out from that close. */
export const seedRef = (f: Fakes, day: string, price: bigint, ticker = 'TQQQ') =>
  f.repos.ibRefPriceRepo.insertIfAbsent({ ticker, tradeDate: day, price, source: 'premarket' })
/**
 * For a test about something else than the price: a day with no stored price reads the newest close before it as its price, so that the
 * plan has the orders worked out from that close.
 */
export function priceAtLastClose(f: Fakes): void {
  const get = f.repos.ibRefPriceRepo.get.bind(f.repos.ibRefPriceRepo)
  f.repos.ibRefPriceRepo.get = async (ticker, tradeDate) => {
    const stored = await get(ticker, tradeDate)
    if (stored !== null) return stored
    const last = (await f.repos.priceHistoryRepo.listForTicker(ticker)).filter((r) => r.tradeDate < tradeDate).sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : 1)).at(-1)
    return last === undefined ? null : { ticker, tradeDate, price: last.close, source: 'premarket', pricedAt: null }
  }
}
export const noneCorrection = (f: Fakes, runId: number, effectiveOn: string) =>
  f.repos.ibCorrectionRepo.insert({ runId, kind: 'none', effectiveOn, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null })

/** Mutes the job's console output for one test; call the returned function to restore it. */
export function silence(): () => void {
  const spies = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(console, 'log').mockImplementation(() => {})]
  return () => { for (const s of spies) s.mockRestore() }
}
