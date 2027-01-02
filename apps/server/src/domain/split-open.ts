import type { ISODate } from '@st/core'
import { normTicker } from '../db/repos-bars'
import type { IbCorrectionRepo, IbCycleRepo, IbRefPriceRepo, IbRunRepo } from './ib/repo-types'
import type { PriceSplitPendingRepo, PriceSplitRepo, PriceSplitRow, RunRepo, RunStatus, SplitCalendarRepo } from './repo-types'
import type { RunPauseCause, RunSplitAnswerRow, RunSplitRepo, SplitEventRepo, SplitEventRow, SplitFound } from './run-split-types'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from './run-split-types'
import { findOpenGroup, findOpenSplit, hasQuestion, type FindSplit, type OpenSplit, type PauseStrategy } from './split-open-find'
import { jumpClosesFrom, jumpOn, type JumpSeen } from './split-jump'
import type { VrRunRepo } from './vr/repo-types'

export { findOpenSplit, hasQuestion, type FindSplit, type OpenSplit, type PauseStrategy }

export interface SplitPauseRun {
  id: number; strategy: PauseStrategy; name: string; ticker: string; status: RunStatus; createdAt: string; pauseCause: RunPauseCause | null
}
/** What the rule needs to know of a run. */
export type SplitRunKey = Pick<SplitPauseRun, 'id' | 'strategy' | 'ticker' | 'status' | 'createdAt'>

export interface OpenSplitRepos {
  splitEventRepo: Pick<SplitEventRepo, 'listForRun'>
  runSplitRepo: Pick<RunSplitRepo, 'listForRun'>
  priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'>
  priceSplitPendingRepo: Pick<PriceSplitPendingRepo, 'list'>
  splitCalendarRepo: Pick<SplitCalendarRepo, 'listForTicker'>
  settingsRepo: { getAll(): Promise<Record<string, string>> }
  priceHistoryRepo: { listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint }[]> }
  ibRefPriceRepo: Pick<IbRefPriceRepo, 'get'>
  ibCorrectionRepo: Pick<IbCorrectionRepo, 'listForRun'>
  ibCycleRepo: Pick<IbCycleRepo, 'latest'>
}

export interface OpenSplitRead {
  open: OpenSplit | null
  /** The day of the first finding of `open`, null without one: a close of it writes the events of `eventsOfSplit` for this day. */
  first: ISODate | null
  events: SplitEventRow[]; answers: RunSplitAnswerRow[]; splits: PriceSplitRow[]
}

export interface OpenSplitDto {
  effectiveOn: ISODate; found: SplitFound; numerator: number | null; denominator: number | null; seen: JumpSeen | null
  /** False: nothing to answer, Resume is the action. */
  question: boolean
}

async function readSplits(repos: OpenSplitRepos, run: SplitRunKey, today: ISODate): Promise<FindSplit> {
  const ticker = normTicker(run.ticker)
  const ib = run.strategy === 'ib'
  const [events, answers, splits, pending, entries, settings, closes, price, corrections, cycle] = await Promise.all([
    repos.splitEventRepo.listForRun(run.id), repos.runSplitRepo.listForRun(run.id), repos.priceSplitRepo.listForTicker(ticker),
    repos.priceSplitPendingRepo.list(ticker), repos.splitCalendarRepo.listForTicker(ticker), repos.settingsRepo.getAll(),
    repos.priceHistoryRepo.listForTicker(ticker, jumpClosesFrom(today)), repos.ibRefPriceRepo.get(ticker, today),
    ib ? repos.ibCorrectionRepo.listForRun(run.id) : [], ib ? repos.ibCycleRepo.latest(run.id) : null,
  ])
  const day = (key: string): ISODate | null => (settings[key] ? (settings[key] as ISODate) : null)
  return {
    run, today, events, answers, splits, entries, corrections, cycle,
    from: day(ib ? SPLIT_PAUSE_FROM : SPLIT_HOLD_FROM), pauseFrom: day(SPLIT_PAUSE_FROM),
    pending,
    jump: jumpOn({ today, closes, price, splits }),
  }
}

/** The oldest split of the run's ticker that applies to it and is not closed for it. Reads only. Null for a closed run. */
export async function openSplitFor(repos: OpenSplitRepos, run: SplitRunKey, today: ISODate): Promise<OpenSplitRead> {
  const read = await readSplits(repos, run, today)
  const found = findOpenGroup(read)
  return { open: found?.split ?? null, first: found?.first ?? null, events: read.events, answers: read.answers, splits: read.splits }
}

/** The oldest open split that has a question, which holds the run's fills; a split with nothing to answer does not hide a later one. */
export async function askedSplit(
  repos: OpenSplitRepos, run: SplitRunKey, today: ISODate,
): Promise<{ hold: OpenSplit | null; first: ISODate | null; answers: RunSplitAnswerRow[] }> {
  const read = await readSplits(repos, run, today)
  const found = findOpenGroup(read, (s) => hasQuestion(run.strategy, s, read.answers, read.corrections))
  return { hold: found?.split ?? null, first: found?.first ?? null, answers: read.answers }
}

/**
 * What a run list, a run page, the Dashboard and /status show; also for a run he paused himself. With `wanted`, the oldest open split it takes
 * instead of the oldest.
 */
export async function openSplitDto(
  repos: OpenSplitRepos, run: SplitRunKey, today: ISODate, wanted?: (split: OpenSplit) => boolean,
): Promise<OpenSplitDto | null> {
  const read = await readSplits(repos, run, today)
  const open = findOpenSplit(read, wanted)
  if (open === null) return null
  const { effectiveOn, found, numerator, denominator, seen } = open
  return { effectiveOn, found, numerator, denominator, seen, question: hasQuestion(run.strategy, open, read.answers, read.corrections) }
}

type RunRepos = { runRepo: Pick<RunRepo, 'list' | 'get'>; vrRunRepo: Pick<VrRunRepo, 'list' | 'get'>; ibRunRepo: Pick<IbRunRepo, 'list' | 'get'> }

const pauseRun = (strategy: PauseStrategy, r: Omit<SplitPauseRun, 'strategy'>): SplitPauseRun => (
  { id: r.id, strategy, name: r.name, ticker: r.ticker, status: r.status, createdAt: r.createdAt, pauseCause: r.pauseCause }
)

/** Every run of every strategy that is active or paused, or those of one ticker. */
export async function liveRuns(repos: RunRepos, ticker?: string): Promise<SplitPauseRun[]> {
  const [mr, vr, ib] = await Promise.all([repos.runRepo.list(), repos.vrRunRepo.list(), repos.ibRunRepo.list()])
  const wanted = ticker === undefined ? null : normTicker(ticker)
  return [...mr.map((r) => pauseRun('mr', r)), ...vr.map((r) => pauseRun('vr', r)), ...ib.map((r) => pauseRun('ib', r))]
    .filter((r) => r.status !== 'closed' && (wanted === null || normTicker(r.ticker) === wanted))
}

/** The run with this `strategy_runs` id, of any strategy and status; null when there is none. */
export async function pauseRunOf(repos: RunRepos, runId: number): Promise<SplitPauseRun | null> {
  const mr = await repos.runRepo.get(runId)
  if (mr) return pauseRun('mr', mr)
  const vr = await repos.vrRunRepo.get(runId)
  if (vr) return pauseRun('vr', vr)
  const ib = await repos.ibRunRepo.get(runId)
  return ib ? pauseRun('ib', ib) : null
}
