import type { ISODate, RunState } from '@st/core'
import { vrBooks } from '@st/strategies/value-rebalancing'
import { heldShares } from './mr-split'
import type { CaptureChoiceRepo } from './capture-choice'
import type { FillRepo, LedgerRepo, OrderRepo, PendingRepo, PriceSplitRow, RunRepo } from './repo-types'
import { loadSplitHold, type HeldSplit, type SplitHoldRepos, type SplitHoldRun } from './run-split-hold'
import { closeInOldTerms, closeThroughAnswers, splitPrefill } from './run-split-prefill'
import type { RunSplitAnswerRow, RunSplitRepo } from './run-split-types'
import type { VrCycleRepo, VrFillRepo, VrPendingRepo, VrRunRepo } from './vr/repo-types'
import { vrSplitsOf } from './vr/split-read'
import { toEngineFill } from './vr/view'

/** A run of either strategy the split routes work on: `id` is the `strategy_runs` id. */
export interface SplitRunRef { id: number; strategy: 'mr' | 'vr'; ticker: string; status: SplitHoldRun['status']; createdAt: string }

export interface SplitAnswerRepos extends Omit<SplitHoldRepos, 'runSplitRepo'> {
  runRepo: Pick<RunRepo, 'get'>
  vrRunRepo: Pick<VrRunRepo, 'get'>
  bucketRepo: { loadState(runId: number): Promise<RunState>; saveState(runId: number, state: RunState): Promise<void> }
  fillRepo: Pick<FillRepo, 'listForRun'>
  vrFillRepo: Pick<VrFillRepo, 'listForRun'>
  vrCycleRepo: Pick<VrCycleRepo, 'latest'>
  ledgerRepo: Pick<LedgerRepo, 'insert'>
  orderRepo: Pick<OrderRepo, 'listForRun' | 'listForRunFrom' | 'setStatus'>
  /** C4 asks instead of answering by itself while the run has fills it has not booked yet: its pending rows and the open capture choices. */
  pendingRepo: Pick<PendingRepo, 'listPending'>
  vrPendingRepo: Pick<VrPendingRepo, 'countPending'>
  captureChoiceRepo: Pick<CaptureChoiceRepo, 'countOpen'>
  runSplitRepo: RunSplitRepo
  priceHistoryRepo: { latestDate(ticker: string): Promise<string | null>; listForTicker(ticker: string, from?: string): Promise<{ tradeDate: string; close: bigint }[]> }
}

/**
 * The pre-fill of an answer: the shares held before the split, the stored close in the old terms (a price in myriadths as a string, so that the
 * web can compute the figures of any ratio; null when none or when it cannot be put in them) and, when the hold has a ratio, the figures it
 * gives. `sharesAfter` and `cashInLieuCents` are null together, when the hold has no ratio.
 */
export interface SplitPrefill { sharesBefore: number; closeOld: string | null; sharesAfter: number | null; cashInLieuCents: number | null }
export interface SplitView { hold: HeldSplit | null; prefill: SplitPrefill | null; answers: RunSplitAnswerRow[] }

/** The run with this `strategy_runs` id, mean reversion first, then Value Rebalancing; null when it is neither. */
export async function findSplitRun(repos: Pick<SplitAnswerRepos, 'runRepo' | 'vrRunRepo'>, runId: number): Promise<SplitRunRef | null> {
  const mr = await repos.runRepo.get(runId)
  if (mr) return { id: mr.id, strategy: 'mr', ticker: mr.ticker, status: mr.status, createdAt: mr.createdAt }
  const vr = await repos.vrRunRepo.get(runId)
  return vr ? { id: vr.id, strategy: 'vr', ticker: vr.ticker, status: vr.status, createdAt: vr.createdAt } : null
}

/** The ids and days of the run's fills, and the creation time of each when its strategy keeps one (Value Rebalancing only). */
export async function runFillDays(repos: SplitAnswerRepos, run: SplitRunRef): Promise<{ id: number; filledOn: ISODate; createdAt: string | null }[]> {
  if (run.strategy === 'mr') return (await repos.fillRepo.listForRun(run.id)).map((f) => ({ id: f.id, filledOn: f.filledOn, createdAt: null }))
  return (await repos.vrFillRepo.listForRun(run.id)).map((f) => ({ id: f.id, filledOn: f.filledOn, createdAt: f.createdAt }))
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
  const old = closeInOldTerms({ close, numerator: hold.numerator, denominator: hold.denominator, effectiveOn: hold.effectiveOn, recorded: hold.recorded })
  const closeOld = old === null ? null : old.toString()
  if (hold.numerator === null || hold.denominator === null) return { sharesBefore: before, closeOld, sharesAfter: null, cashInLieuCents: null }
  const { sharesAfter, cashInLieuCents } = splitPrefill({
    sharesBefore: before, numerator: hold.numerator, denominator: hold.denominator, close, effectiveOn: hold.effectiveOn, recorded: hold.recorded,
  })
  return { sharesBefore: before, closeOld, sharesAfter, cashInLieuCents }
}

/** The hold of the run, the pre-fill of its answer and its answers; no hold, no pre-fill. */
export async function splitView(repos: SplitAnswerRepos, run: SplitRunRef, today: ISODate): Promise<SplitView> {
  const { hold, answers, splits } = await loadSplitHold(repos, run, today)
  if (hold === null) return { hold, prefill: null, answers }
  const before = await sharesBefore(repos, run, hold.effectiveOn, answers)
  return { hold, prefill: await prefillFor(repos, run, hold, before, { answers, splits, today }), answers }
}
