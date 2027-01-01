import type { SplitEvent } from '@st/market-data'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { todayEt } from '../src/domain/ny-time'
import { pauseDepsOf, type TellSplit, type TellWhat } from '../src/domain/split-pause-types'
import type { SplitPauseRun } from '../src/domain/split-open'
import type { SplitEventRow } from '../src/domain/run-split-types'
import type { DayDeps } from '../src/pipeline/day'
import { NOW } from './split-events-fixture'
import { PREV, PRICED_AT, splitWorld } from './split-open-fixture'

export const LAST_CLOSE = 1_201_000n
export const JUMPED = 604_000n

/**
 * `splitWorld` with the day jobs' deps at 10:45 New York of TODAY. The provider answers `provider`: the close of PREV (null: the fetch
 * fails) with its splits, and the price of today (null: none). `calls` names the ticker of every request; `tell` records and marks the event
 * told, and for MR and VR asked.
 */
export function jumpFixture() {
  const w = splitWorld()
  const clock = { at: new Date(NOW) }
  const provider = { close: LAST_CLOSE as bigint | null, price: JUMPED as bigint | null, splits: [] as SplitEvent[] }
  const calls = { close: [] as string[], price: [] as string[] }
  const deps: DayDeps = {
    today: () => todayEt(clock.at), now: () => clock.at,
    fetchLastClose: async (ticker) => {
      calls.close.push(ticker)
      if (provider.close === null) throw new Error('close down')
      return { date: PREV, close: provider.close, splits: provider.splits }
    },
    persistClose: async (ticker, tradeDate, close) => { await w.repos.priceHistoryRepo.upsertMany([{ ticker, tradeDate, close }]) },
    fetchPriceOfToday: async (ticker) => {
      calls.price.push(ticker)
      return provider.price === null ? null : { price: provider.price, at: PRICED_AT, session: 'pre' }
    },
    crossCheck: async () => ({ agree: true }), send: async () => {}, allowedChatIds: ['c1'], repos: w.repos,
    params: () => DEFAULT_MR_PARAMS, digestLang: 'en',
  }
  const told: { runId: number; what: TellWhat; event: SplitEventRow }[] = []
  const tell: TellSplit = async (_deps, run, event, what, cancelled) => {
    told.push({ runId: run.id, what, event })
    cancelled?.turn?.done()
    const at = Math.floor(clock.at.getTime() / 1000)
    await w.repos.splitEventRepo.setTold(run.id, event.effectiveOn, at)
    if (run.strategy !== 'ib') await w.repos.splitEventRepo.setAsked(run.id, event.effectiveOn, at)
  }
  const events = (run: SplitPauseRun) => w.repos.splitEventRepo.listForRun(run.id)
  const runRow = async (id: number) => (await w.repos.runRepo.get(id)) ?? (await w.repos.vrRunRepo.get(id)) ?? (await w.repos.ibRunRepo.get(id))
  const status = async (run: SplitPauseRun) => (await runRow(run.id))!.status
  const storedPrice = async (ticker = 'TQQQ') => (await w.repos.ibRefPriceRepo.get(ticker, deps.today()))?.price ?? null

  return { w, deps, pauseDeps: pauseDepsOf(deps), clock, provider, calls, told, tell, events, status, storedPrice }
}
