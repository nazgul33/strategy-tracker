import type { ISODate, RunState } from '@st/core'
import { vrBooks } from '@st/strategies/value-rebalancing'
import { heldShares } from './mr/split'
import type { CaptureChoiceRepo } from './capture-choice'
import type { FillRepo, OrderRepo, PendingRepo, PriceSplitRow, RunRepo } from './repo-types'
import type { RunPauseCause } from './repo-types'
import type { HeldSplit, SplitHoldRun } from './run-split-hold'
import { closeOfPrefill, closeThroughAnswers, splitPrefill } from './run-split-prefill'
import type { RunSplitAnswerRow, RunSplitRepo, SplitEventRepo } from './run-split-types'
import { hasQuestion, openSplitFor, type OpenSplit, type OpenSplitRepos } from './split-open'
import type { VrCycleRepo, VrFillRepo, VrPendingRepo, VrRunRepo } from './vr/repo-types'
import { vrSplitsOf } from './vr/split-read'
import { toEngineFill } from './vr/view'

/** A run of either strategy the split routes work on: `id` is the `strategy_runs` id. */
export interface SplitRunRef {
  id: number; strategy: 'mr' | 'vr'; ticker: string; status: SplitHoldRun['status']; pauseCause: RunPauseCause | null; createdAt: string
}

export interface SplitAnswerRepos extends Omit<OpenSplitRepos, 'runSplitRepo' | 'splitEventRepo' | 'priceHistoryRepo'> {
  splitEventRepo: Pick<SplitEventRepo, 'listForRun' | 'put'>
  runRepo: Pick<RunRepo, 'get'>
  vrRunRepo: Pick<VrRunRepo, 'get'>
  bucketRepo: { loadState(runId: number): Promise<RunState> }
  fillRepo: Pick<FillRepo, 'listForRun'>
  vrFillRepo: Pick<VrFillRepo, 'listForRun'>
  vrCycleRepo: Pick<VrCycleRepo, 'latest'>
  orderRepo: Pick<OrderRepo, 'listForRun' | 'listForRunFrom' | 'setStatus'>
  /** C4 asks instead of answering by itself while the run has fills it has not booked yet: its pending rows and the open capture choices. */
  pendingRepo: Pick<PendingRepo, 'listPending'>
  vrPendingRepo: Pick<VrPendingRepo, 'countPending'>
  captureChoiceRepo: Pick<CaptureChoiceRepo, 'listOpen'>
  runSplitRepo: RunSplitRepo
  priceHistoryRepo: { latestDate(ticker: string): Promise<string | null>; listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint }[]> }
}

/**
 * The pre-fill of an answer: the shares held before the split, the stored close with its terms (`price` in myriadths as a string, `terms` 'old'
 * or 'new', so that the web can compute the figures of any ratio the way `splitPrefill` does; null when no close is stored) and, when the hold
 * has a ratio, the figures it gives. `sharesAfter` and `cashInLieuCents` are null together, when the hold has no ratio.
 */
export interface SplitPrefill { sharesBefore: number; close: { price: string; terms: 'old' | 'new' } | null; sharesAfter: number | null; cashInLieuCents: number | null }
/** `hold` is the run's open split; `question` is false when there is nothing to answer, and then there is no pre-fill. */
export interface SplitView {
  hold: OpenSplit | null; question: boolean; fillsAfter: FillDay[]; prefill: SplitPrefill | null; answers: RunSplitAnswerRow[]
}
export interface FillDay { date: ISODate; count: number }

/** The run with this `strategy_runs` id, mean reversion first, then Value Rebalancing; null when it is neither. */
export async function findSplitRun(repos: Pick<SplitAnswerRepos, 'runRepo' | 'vrRunRepo'>, runId: number): Promise<SplitRunRef | null> {
  const mr = await repos.runRepo.get(runId)
  if (mr) return { id: mr.id, strategy: 'mr', ticker: mr.ticker, status: mr.status, pauseCause: mr.pauseCause, createdAt: mr.createdAt }
  const vr = await repos.vrRunRepo.get(runId)
  return vr ? { id: vr.id, strategy: 'vr', ticker: vr.ticker, status: vr.status, pauseCause: vr.pauseCause, createdAt: vr.createdAt } : null
}

/** The ids and days of the run's fills, and the creation time of each when its strategy keeps one (Value Rebalancing only). */
export async function runFillDays(repos: SplitAnswerRepos, run: SplitRunRef): Promise<{ id: number; filledOn: ISODate; createdAt: string | null }[]> {
  if (run.strategy === 'mr') return (await repos.fillRepo.listForRun(run.id)).map((f) => ({ id: f.id, filledOn: f.filledOn, createdAt: null }))
  return (await repos.vrFillRepo.listForRun(run.id)).map((f) => ({ id: f.id, filledOn: f.filledOn, createdAt: f.createdAt }))
}

/** The fills of the run dated on or after the split's day, counted by day: figures cannot be stored over them (C8); "no split" can. */
export async function fillsAfter(repos: SplitAnswerRepos, run: SplitRunRef, day: ISODate): Promise<FillDay[]> {
  const days = (await runFillDays(repos, run)).map((f) => f.filledOn).filter((d) => d >= day).sort()
  return [...new Set(days)].map((date) => ({ date, count: days.filter((d) => d === date).length }))
}

/** The run's shares before the split of `day`: mean reversion's held buckets in the stored state; VR's books over the fills dated before it. */
export async function sharesBefore(repos: SplitAnswerRepos, run: SplitRunRef, day: ISODate, answers: readonly RunSplitAnswerRow[]): Promise<number> {
  if (run.strategy === 'mr') return heldShares(await repos.bucketRepo.loadState(run.id))
  const fills = (await repos.vrFillRepo.listForRun(run.id)).filter((f) => f.filledOn < day)
  return vrBooks(fills.map(toEngineFill), [], vrSplitsOf(answers.filter((a) => a.effectiveOn < day))).shares
}

/** The pre-fill of the answer to `hold`, for `before` shares: the close read is the newest stored, through the answers the provider has not recorded; a hold with no ratio gets no figures. */
export async function prefillFor(
  repos: SplitAnswerRepos, run: SplitRunRef, hold: HeldSplit, before: number, i: { answers: readonly RunSplitAnswerRow[]; splits: readonly PriceSplitRow[]; today: ISODate },
): Promise<SplitPrefill> {
  const latest = await repos.priceHistoryRepo.latestDate(run.ticker)
  const row = latest === null ? undefined : (await repos.priceHistoryRepo.listForTicker(run.ticker, latest)).at(-1)
  const date = row?.tradeDate as ISODate | undefined
  const close = row === undefined ? null : { date: date!, close: closeThroughAnswers({ date: date!, close: row.close }, i.answers, i.splits, i.today) }
  const shown = closeOfPrefill(close, hold.effectiveOn, hold.recorded)
  if (hold.numerator === null || hold.denominator === null) return { sharesBefore: before, close: shown, sharesAfter: null, cashInLieuCents: null }
  const { sharesAfter, cashInLieuCents } = splitPrefill({
    sharesBefore: before, numerator: hold.numerator, denominator: hold.denominator, close, effectiveOn: hold.effectiveOn, recorded: hold.recorded,
  })
  return { sharesBefore: before, close: shown, sharesAfter, cashInLieuCents }
}

/** The open split of the run, the pre-fill of its answer and its answers. */
export async function splitView(repos: SplitAnswerRepos, run: SplitRunRef, today: ISODate): Promise<SplitView> {
  const { open, answers, splits } = await openSplitFor(repos, run, today)
  if (open === null) return { hold: null, question: false, fillsAfter: [], prefill: null, answers }
  const question = hasQuestion(run.strategy, open, answers, [])
  const after = await fillsAfter(repos, run, open.effectiveOn)
  if (!question) return { hold: open, question, fillsAfter: after, prefill: null, answers }
  const before = await sharesBefore(repos, run, open.effectiveOn, answers)
  return { hold: open, question, fillsAfter: after, prefill: await prefillFor(repos, run, open, before, { answers, splits, today }), answers }
}
