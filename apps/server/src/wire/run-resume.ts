import { DomainError, type ISODate } from '@st/core'
import { removeIbSplitAnswer } from '../domain/ib/corrections'
import { nyNowOf, orderDay, type NyNow } from '../domain/ib/order-day'
import { readLocked } from '../domain/ib/runs'
import { splitAnswerOn } from '../domain/ib/splits'
import { buildIbSummary } from '../domain/ib/view'
import { withRunLock } from '../domain/run-lock'
import type { SplitEventRow } from '../domain/run-split-types'
import { near } from '../domain/split-calendar'
import { askedSplit, hasQuestion, openSplitFor, pauseRunOf, type OpenSplit, type OpenSplitDto, type SplitPauseRun } from '../domain/split-open'
import type { SplitPauseDeps } from '../domain/split-pause-types'
import type { TodayAnswer } from '../domain/today-answer'

/** `look`: stores the price of now for the ticker, so that a split it shows is found. `sendToday`: sends the run's orders of today again. */
export interface SplitHooks { look(ticker: string): Promise<void>; sendToday(runId: number): Promise<TodayAnswer> }
export interface ResumeDeps extends SplitPauseDeps { splitHooks?: SplitHooks }
export type ResumeAnswer =
  | { kind: 'resumed'; today: TodayAnswer } | { kind: 'active' } | { kind: 'refused'; code: 'split-unanswered'; split: OpenSplitDto }
  | { kind: 'not-found' } | { kind: 'closed' }

const refusal = ({ effectiveOn, found, numerator, denominator, seen }: OpenSplit): ResumeAnswer => (
  { kind: 'refused', code: 'split-unanswered', split: { effectiveOn, found, numerator, denominator, seen, question: true } }
)

async function setActive(deps: ResumeDeps, run: SplitPauseRun, now: NyNow): Promise<void> {
  const { repos } = deps
  if (run.strategy === 'mr') return repos.runRepo.updateStatus(run.id, 'active')
  if (run.strategy === 'vr') return repos.vrRunRepo.updateStatus(run.id, 'active')
  await repos.ibHoldRepo.closeOpen(run.id, orderDay(now))
  await repos.ibRunRepo.updateStatus(run.id, 'active', null)
}

/**
 * Closes every open split of the run as resumed and makes the run active, unless one of them has a question: then it answers the refusal.
 * `sure`: he said "No split, I am sure", which answers the question of an IB run's recorded split. Inside the run lock.
 */
async function resumeLocked(deps: ResumeDeps, run: SplitPauseRun, sure: boolean): Promise<ResumeAnswer | null> {
  const { repos } = deps
  const today = deps.today()
  const now = nyNowOf(deps)
  const { hold } = await askedSplit(repos, run, today)
  const confirmed: ISODate | null = sure && run.strategy === 'ib' && hold?.found === 'recorded' ? hold.effectiveOn : null
  if (hold !== null && confirmed === null) return refusal(hold)

  const close = (runId: number, effectiveOn: ISODate, split: Pick<SplitEventRow, 'found' | 'numerator' | 'denominator'>) =>
    repos.splitEventRepo.close(runId, effectiveOn, {
      closedBy: 'resumed', at: now.at, found: split.found, numerator: split.numerator, denominator: split.denominator, activate: true,
      ...(run.strategy === 'ib' ? { ibHoldEndsOn: orderDay(now) } : {}),
    })
  for (;;) {
    const { open, events, answers } = await openSplitFor(repos, run, today)
    if (open === null) break
    const corrections = run.strategy === 'ib' ? await repos.ibCorrectionRepo.listForRun(run.id) : []
    if (hasQuestion(run.strategy, open, answers, corrections) && open.effectiveOn !== confirmed) return refusal(open)
    const own = events.filter((e) => near(e.effectiveOn, open.effectiveOn))
    const left = own.filter((e) => e.closedAt === null)
    const targets = left.length > 0 ? left : own.slice(0, 1)
    // A split found with no event of the run gets one: without it the next check would stop the run for it again.
    if (targets.length === 0) {
      const { effectiveOn, found, numerator, denominator, seen } = open
      await repos.splitEventRepo.put({
        runId: run.id, effectiveOn, found, numerator, denominator, seen, was: run.status === 'paused' ? 'paused' : 'active', openedAt: now.at,
        toldAt: null, askedAt: null, voidedIds: [], ordersWait: false, hadFills: false, closedAt: now.at, closedBy: 'resumed',
      })
    }
    for (const e of targets) await close(run.id, e.effectiveOn, open)
  }
  for (const e of await repos.splitEventRepo.listForRun(run.id)) {
    if (e.closedAt === null) await close(run.id, e.effectiveOn, e)
  }
  // A run he paused himself, or one with no event, is still paused.
  if ((await pauseRunOf(repos, run.id))?.status === 'paused') await setActive(deps, run, now)
  return null
}

const unresumable = (run: SplitPauseRun | null): ResumeAnswer | null => {
  if (run === null) return { kind: 'not-found' }
  if (run.status === 'closed') return { kind: 'closed' }
  return run.status === 'active' ? { kind: 'active' } : null
}

async function sendAfter(hooks: SplitHooks | undefined, runId: number): Promise<TodayAnswer> {
  if (hooks === undefined) return { kind: 'none', why: 'off' }
  try {
    return await hooks.sendToday(runId)
  } catch (e) {
    console.error('resume: sending today\'s orders failed:', { runId }, String(e))
    return { kind: 'none', why: 'failed' }
  }
}

async function resume(deps: ResumeDeps, runId: number, sure: boolean): Promise<ResumeAnswer> {
  const listed = await pauseRunOf(deps.repos, runId)
  const early = unresumable(listed)
  if (early !== null) return early
  try {
    await deps.splitHooks?.look(listed!.ticker)
  } catch (e) {
    console.error('resume: the look at the price failed:', { runId, ticker: listed!.ticker }, String(e))
  }
  const refused = await withRunLock(runId, async () => {
    const run = await pauseRunOf(deps.repos, runId)
    return unresumable(run) ?? resumeLocked(deps, run!, sure)
  })
  if (refused !== null) return refused
  return { kind: 'resumed', today: await sendAfter(deps.splitHooks, runId) }
}

/**
 * The only way to resume a run, of any strategy: looks at the price, then under the run lock refuses while a split has no answer, else closes
 * its splits and makes it active, then sends today's orders. Takes the run lock, so call it outside one.
 */
export function resumeRun(deps: ResumeDeps, runId: number): Promise<ResumeAnswer> {
  return resume(deps, runId, false)
}

/** IB, a record after his "no split": [No split, I am sure]. */
export function confirmNoSplit(deps: ResumeDeps, runId: number): Promise<ResumeAnswer> {
  return resume(deps, runId, true)
}

/** IB, the same: [Count the split]. Removes the "no split"; the run counts the record and stays paused. */
export async function countSplit(
  deps: ResumeDeps, runId: number,
): Promise<{ kind: 'counted'; shares: number } | { kind: 'refused'; code: 'ib-cycle-closed' | 'split-not-held' } | { kind: 'not-found' }> {
  const { repos } = deps
  const run = await pauseRunOf(repos, runId)
  if (run === null) return { kind: 'not-found' }
  const ib = await repos.ibRunRepo.get(runId)
  const { hold } = await askedSplit(repos, run, deps.today())
  // A recorded split of an IB run asks only after a "no split" of its day.
  if (ib === null || hold === null || hold.found !== 'recorded') return { kind: 'refused', code: 'split-not-held' }
  const denial = splitAnswerOn(await repos.ibCorrectionRepo.listForRun(runId), hold.effectiveOn)!
  const now = nyNowOf(deps)
  try {
    await removeIbSplitAnswer(ib, denial.id, { repos, now })
  } catch (e) {
    if (e instanceof DomainError && e.kind === 'ib-cycle-closed') return { kind: 'refused', code: 'ib-cycle-closed' }
    throw e
  }
  const read = await withRunLock(runId, () => readLocked(ib, { repos, now }))
  return { kind: 'counted', shares: buildIbSummary({ ...read, waitingCount: 0 }).shares }
}

/** Late-bound hooks for main.ts: the routes are built before the day dependencies, and a call made before `ready` waits for them. */
export function lateSplitHooks(): { hooks: SplitHooks; ready(h: SplitHooks): void } {
  let resolve!: (h: SplitHooks) => void
  const late = new Promise<SplitHooks>((r) => { resolve = r })
  return {
    hooks: { look: (ticker) => late.then((h) => h.look(ticker)), sendToday: (runId) => late.then((h) => h.sendToday(runId)) },
    ready: (h) => resolve(h),
  }
}
