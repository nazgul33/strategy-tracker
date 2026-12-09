import { emptyState } from '@st/core'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { runMorningPipeline } from '../src/pipeline/day'
import { setup } from './vr-day-fixture'

export type S = Awaited<ReturnType<typeof setup>>
type Status = 'paused' | 'closed'

export const PREV = '2026-11-23'

export async function mrRun(s: S, ticker: string, name: string, status: Status) {
  const id = await s.f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name, poolCents: 1_000_000, costPpm: 30, initialRunState: emptyState(10) })
  await s.f.repos.runRepo.updateStatus(id, status)
}

export async function vrRun(s: S, ticker: string, name: string, status: Status) {
  const id = await s.f.repos.vrRunRepo.create({
    ...DEFAULT_VR_SETTINGS, ticker, name, costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-20',
  })
  await s.f.repos.vrRunRepo.updateStatus(id, status)
}

export async function ibRun(s: S, ticker: string, name: string, status: Status, closedOn?: string) {
  const id = await s.f.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 200_000), ticker, name, costPpm: 0, startDate: '2026-11-20' })
  await s.f.repos.ibRunRepo.updateStatus(id, status, null, closedOn)
}

/** Stores a close of 500000 for each of the days, as an earlier morning or evening would have. */
export const storeCloses = (s: S, ticker: string, days: string[]) =>
  s.f.repos.priceHistoryRepo.upsertMany(days.map((tradeDate) => ({ ticker, tradeDate, close: 500_000n })))

export interface Opts { today?: string; cc?: boolean; latest?: 'store' | 'throws' | 'absent'; extra?: (s: S) => Promise<void> }

// Active runs TSLA (MR) and TQQQ (VR); the extra runs are created last so every other run keeps its id.
export async function morning(o: Opts = {}) {
  const s = await setup(
    { today: () => o.today ?? '2026-11-24', crossCheck: async () => ({ agree: o.cc ?? true }) },
    { mr: 'TSLA', vr: 'TQQQ', close: { date: PREV, close: 520_000n } },
  )
  s.deps.persistClose = async (tk, d, c) => {
    s.persisted.push([tk, d, c])
    await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: tk, tradeDate: d, close: c }])
  }
  s.deps.fetchLastClose = async (tk) => {
    s.fetched.push(tk)
    if (tk === 'BAD') throw new Error('boom')
    return { date: PREV, close: 520_000n }
  }
  s.deps.latestStoredCloseDate = async (tk) => (await s.f.repos.priceHistoryRepo.listForTicker(tk)).at(-1)?.tradeDate ?? null
  if (o.latest === 'throws') s.deps.storedCloseDates = async () => { throw new Error('db') }
  else if (o.latest !== 'absent') {
    s.deps.storedCloseDates = async (tk, from) => (await s.f.repos.priceHistoryRepo.listForTicker(tk, from)).map((r) => r.tradeDate)
  }
  await o.extra?.(s)
  const result = await runMorningPipeline(s.deps)
  return { s, result }
}

export const count = (s: S, tk: string) => s.fetched.filter((t) => t === tk).length
export const stored = (s: S, tk: string) => s.persisted.filter(([t]) => t === tk)
