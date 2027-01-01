import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { HttpRepoSurface } from '../src/http/app'
import type { SplitEventRow, SplitEventWrite } from '../src/domain/repo-types'
import { ibRunInput } from './ib-day-fixture'

export type SplitEventRepos = Pick<HttpRepoSurface,
  'splitEventRepo' | 'runRepo' | 'vrRunRepo' | 'ibRunRepo' | 'ibHoldRepo' | 'ibDayCancelRepo' | 'orderRepo' | 'runSplitRepo' | 'bucketRepo' | 'ledgerRepo'>

export const DAY = '2027-02-10'
export const evidence = { splitTrigger: 'premarket', priceBefore: 1_201_000n, priceAfter: 604_000n } as const
export const seen = { before: 1_201_000n, beforeOn: '2027-02-09', after: 604_000n, afterOn: DAY, afterAt: 1_802_252_000, ratioNum: 2, ratioDen: 1 }
const unique = (prefix: string) => `${prefix}-${Math.floor(Math.random() * 1e12)}`

/** The repositories of one case, with runs of each strategy and shorthands over them. */
export async function splitEventSetup(make: () => Promise<SplitEventRepos>) {
  const repos = await make()
  const repo = repos.splitEventRepo
  const mrRun = () => repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TQQQ', name: unique('mr'), poolCents: 1_000_000, costPpm: 0 })
  const vrRun = () => repos.vrRunRepo.create({
    ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: unique('vr'), costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2027-02-01',
  })
  const ibRun = () => repos.ibRunRepo.create(ibRunInput('TQQQ', unique('ib'), '2027-02-09'))
  const runRow = async (id: number) => {
    const run = (await repos.runRepo.get(id)) ?? (await repos.vrRunRepo.get(id)) ?? (await repos.ibRunRepo.get(id))
    return { status: run!.status, pauseCause: run!.pauseCause }
  }
  const w = (runId: number, over: Partial<SplitEventWrite> = {}): SplitEventWrite =>
    ({ runId, effectiveOn: DAY, found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1000, ...over })
  const row = (runId: number, over: Partial<SplitEventRow> = {}): SplitEventRow => ({
    runId, effectiveOn: DAY, found: 'jump', numerator: null, denominator: null, seen, was: 'active', openedAt: 1000, toldAt: 1000, askedAt: null,
    voidedIds: [], ordersWait: false, hadFills: false, closedAt: null, closedBy: null, ...over,
  })
  const holds = async (id: number) => (await repos.ibHoldRepo.listForRun(id))
    .map((h) => [h.reason, h.fromDate, h.toDate, h.splitTrigger, h.priceBefore, h.priceAfter])
  return { repos, repo, mrRun, vrRun, ibRun, runRow, w, row, holds }
}
