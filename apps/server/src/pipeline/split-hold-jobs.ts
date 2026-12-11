import { isTradingDay } from '@st/calendar'
import { vrBooks } from '@st/strategies/value-rebalancing'
import { normTicker } from '../db/repos-bars'
import type { NewPriceSplit } from '../domain/repo-types'
import { findSplitRun, type SplitRunRef } from '../domain/run-split-answer'
import { loadSplitHold } from '../domain/run-split-hold'
import { withRunLock } from '../domain/run-lock'
import { etTime } from '../domain/ny-time'
import { vrSplitsOf } from '../domain/vr/split-read'
import { toEngineFill } from '../domain/vr/view'
import type { RecordedContext } from '../market/splits'
import { fetchCheckedClose, fetchClose } from './close'
import type { DayDeps } from './day'
import { computeAndSave, sendDigest } from './day-plan'
import { notifyDay } from './notify'
import { closeThrough, holdStep } from './split-hold-step'
import { renderVrCycleMessage } from './vr-day'

/** The day the orders of the run were planned after an answer, or why nothing was: the market was closed, the morning job is still to run or the day's close has passed, the run is still held, not active or has no close, or the answer left the orders as they were. */
export type AfterAnswer = 'planned' | 'after-close' | 'not-trading' | 'before-morning' | 'held' | 'inactive' | 'no-close' | 'unchanged'

const MORNING_JOB = '07:30'
const MARKET_CLOSE = '16:00'
const nowOf = (deps: DayDeps): Date => (deps.now ?? (() => new Date()))()

/**
 * The recorder's step after a split is recorded, whatever `ctx.announce` says (a quietly recorded split holds runs too): every active or paused
 * MR and VR run on the ticker is asked its question, or answered by itself when it holds no shares (`holdStep`). A run whose step fails is
 * logged and the others go on; never throws. A mean reversion run answered by itself has the day planned again (`planMrAfterSplitAnswer`, the
 * same rules as after an owner's answer; a Value Rebalancing run needs nothing).
 */
export function makeSplitHoldStart(deps: DayDeps): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void> {
  return async (split) => {
    const today = deps.today()
    const ticker = normTicker(split.ticker)
    for (const [strategy, repo] of [['mr', deps.repos.runRepo], ['vr', deps.repos.vrRunRepo]] as const) {
      let runs
      try {
        runs = await repo.list()
      } catch (e) {
        console.error('[splits] split hold start: the runs could not be listed:', strategy, ticker, String(e))
        continue
      }
      for (const r of runs) {
        if (r.status === 'closed' || normTicker(r.ticker) !== ticker) continue
        try {
          const step = await holdStep(deps, { id: r.id, strategy, ticker, status: r.status, createdAt: r.createdAt }, today)
          if (step.auto !== undefined && strategy === 'mr') await planMrAfterSplitAnswer(deps, r.id)
        } catch (e) {
          console.error('[splits] split hold start failed:', { runId: r.id, ticker }, String(e))
        }
      }
    }
  }
}

/**
 * After a split answer, the day's orders of a mean reversion run in the new terms, as the morning plan sends them. Only on a trading day from
 * 07:30 (before it the morning job plans) to 16:00 New York. Under the run lock: the run's `open` orders dated today are cancelled (reason
 * `split`) and the day is planned from the stored state and the close read through the answers; the buckets are aged only when no order is
 * dated today (the morning did not plan the run: it was held), so they are never aged twice. A "no split" answer leaves existing orders as
 * they are. The digest is sent after the lock is let go.
 */
export async function planMrAfterSplitAnswer(deps: DayDeps, runId: number): Promise<AfterAnswer> {
  const today = deps.today()
  if (!isTradingDay(today)) return 'not-trading'
  const time = etTime(nowOf(deps))
  if (time >= MARKET_CLOSE) return 'after-close'
  if (time < MORNING_JOB) return 'before-morning'
  const listed = await deps.repos.runRepo.get(runId)
  if (!listed || listed.status !== 'active') return 'inactive'
  const checked = await fetchCheckedClose(deps, listed, today)
  if (!checked) return 'no-close'
  const planned = await withRunLock(runId, async () => {
    const run = await deps.repos.runRepo.get(runId)
    if (!run || run.status !== 'active') return 'inactive' as const
    const step = await loadSplitHold(deps.repos, { id: run.id, ticker: run.ticker, status: run.status, createdAt: run.createdAt }, today)
    if (step.hold !== null) return 'held' as const
    const todays = await deps.repos.orderRepo.listForRun(run.id, today)
    // `answers` is in day order, so the last is the newest split's answer, the one this call follows; "no split" changes nothing to re-plan
    if (todays.length > 0 && step.answers.at(-1)?.kind === 'none') return 'unchanged' as const
    for (const o of todays) if (o.status === 'open') await deps.repos.orderRepo.setStatus(o.id, 'cancelled', 'split')
    return { run, day: await computeAndSave(deps, run, today, closeThrough(checked, step, today).close, todays.length === 0) }
  })
  if (typeof planned === 'string') return planned
  await sendDigest(deps, planned.run, today, planned.day, checked.closeDate)
  return 'planned'
}

/**
 * After a split answer, the message of the VR run's current cycle again, in the new terms (the ladder and the books read through the answers,
 * the close through them too). Nothing is sent, and the answer is false, for a run that is not active, still held, has no cycle or whose newest
 * answer is "no split", or when no close can be read. Read only: no lock, nothing written.
 */
export async function sendVrLadderAgain(deps: DayDeps, runId: number): Promise<boolean> {
  const run = await deps.repos.vrRunRepo.get(runId)
  if (!run || run.status !== 'active') return false
  const today = deps.today()
  const step = await loadSplitHold(deps.repos, { id: run.id, ticker: run.ticker, status: run.status, createdAt: run.createdAt }, today)
  if (step.hold !== null || step.answers.at(-1)?.kind === 'none') return false
  const cycle = await deps.repos.vrCycleRepo.latest(run.id)
  if (!cycle) return false
  const fetched = await fetchClose(deps, run.ticker, today)
  if (!fetched) return false
  const [fills, moves] = await Promise.all([deps.repos.vrFillRepo.listForRun(run.id), deps.repos.vrCashRepo.listForRun(run.id)])
  const books = vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(step.answers))
  const text = renderVrCycleMessage({ kind: 'vr-cycle', cycle, books, fills, answers: step.answers, close: closeThrough(fetched, step, today) }, run, deps.digestLang)
  await notifyDay(deps, run.id, text, 'vr-cycle')
  return true
}

/** What follows a stored split answer for a run of either strategy: MR's orders planned, VR's cycle message sent again. Nothing for an unknown run. A throw goes to the caller. */
export function makeAfterSplitAnswer(deps: DayDeps): (runId: number) => Promise<void> {
  return async (runId) => {
    const run: SplitRunRef | null = await findSplitRun(deps.repos, runId)
    if (run === null) return
    if (run.strategy === 'mr') await planMrAfterSplitAnswer(deps, runId)
    else await sendVrLadderAgain(deps, runId)
  }
}
