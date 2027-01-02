import { DomainError, type ISODate } from '@st/core'
import { removeIbSplitAnswer } from '../domain/ib/corrections'
import { IbNotFoundError } from '../domain/ib/entry'
import { nyNowOf, orderDay, type NyNow } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { readLocked } from '../domain/ib/runs'
import { splitAnswerOn } from '../domain/ib/splits'
import { buildIbSummary } from '../domain/ib/view'
import { withRunLock } from '../domain/run-lock'
import { pauseForSplitLocked } from '../domain/run-pause'
import type { SplitEventRow } from '../domain/run-split-types'
import { near } from '../domain/split-calendar'
import { askedSplit, hasQuestion, openSplitFor, pauseRunOf, type OpenSplit, type OpenSplitDto, type SplitPauseRun } from '../domain/split-open'
import { answeredWithFigures, eventsOfSplit } from '../domain/split-open-find'
import type { SplitPauseDeps, SplitPauseRepos } from '../domain/split-pause-types'
import type { TodayAnswer } from '../domain/today-answer'
import { ladderWaits } from '../pipeline/vr-day'

/** `look`: stores the price of now for the ticker, so that a split it shows is found. `sendToday`: sends the run's orders of today again (`owed`: `sendToday`). */
export interface SplitHooks { look(ticker: string): Promise<void>; sendToday(runId: number, owed?: boolean): Promise<TodayAnswer> }
export interface ResumeDeps extends SplitPauseDeps { splitHooks: SplitHooks }
export type ResumeAnswer =
  | { kind: 'resumed'; today: TodayAnswer } | { kind: 'active' } | { kind: 'refused'; code: 'split-unanswered'; split: OpenSplitDto }
  /** `confirmNoSplit` only: his "no split" is gone, so the run counts the split. Nothing was changed (`split-pause-already-counted`). */
  | { kind: 'refused'; code: 'split-counted'; shares: number }
  /** `confirmNoSplit` only: the split the press showed is not the one asked, and its "no split" is gone. Nothing was changed. */
  | { kind: 'refused'; code: 'split-not-held' }
  | { kind: 'not-found' } | { kind: 'closed' }

/** Each round of a resume closes one split. More than this many means one is found again after it was closed, or a very long row of them. */
const MAX_ROUNDS = 10

const refusal = ({ effectiveOn, found, numerator, denominator, seen }: OpenSplit): ResumeAnswer => (
  { kind: 'refused', code: 'split-unanswered', split: { effectiveOn, found, numerator, denominator, seen, question: true } }
)

async function setActive(deps: ResumeDeps, run: SplitPauseRun, now: NyNow): Promise<void> {
  const { repos } = deps
  if (run.strategy === 'mr') return repos.runRepo.updateStatus(run.id, 'active')
  if (run.strategy === 'vr') return repos.vrRunRepo.updateStatus(run.id, 'active')
  await repos.ibHoldRepo.closeOpen(run.id, orderDay(now))
  await repos.ibRunRepo.updateStatus(run.id, 'active')
}

/** The shares an IB run counts now. Inside the run lock. */
export async function ibShares(ib: IbRunRow, repos: SplitPauseRepos, now: NyNow): Promise<number> {
  const read = await readLocked(ib, { repos, now })
  return buildIbSummary({ ...read, waitingCount: 0 }).shares
}

/** The oldest question there would be with his "no split" of `day` confirmed: the same read without that correction. */
async function otherQuestion(repos: SplitPauseRepos, run: SplitPauseRun, today: ISODate, day: ISODate): Promise<OpenSplit | null> {
  const kept = (await repos.ibCorrectionRepo.listForRun(run.id)).filter((c) => !(c.kind === 'none' && c.effectiveOn === day))
  return (await askedSplit({ ...repos, ibCorrectionRepo: { listForRun: async () => kept } }, run, today)).hold
}

/** IB: whether the newest recorded split the run was stopped for still has his "no split", so that there is something to stand by. */
async function stillDenied(repos: SplitPauseRepos, runId: number): Promise<boolean> {
  const last = (await repos.splitEventRepo.listForRun(runId)).filter((e) => e.found === 'recorded').at(-1)
  return last !== undefined && splitAnswerOn(await repos.ibCorrectionRepo.listForRun(runId), last.effectiveOn)?.kind === 'none'
}

/** Whether his "no split" of the split of `day` is there. */
export async function deniesSplit(repos: Pick<SplitPauseRepos, 'ibCorrectionRepo'>, runId: number, day: ISODate): Promise<boolean> {
  return (await repos.ibCorrectionRepo.listForRun(runId)).some((c) => c.kind === 'none' && near(c.effectiveOn, day))
}

/**
 * Closes every open split of the run and makes the run active, unless one of them has a question: then it answers the refusal. A refusal first
 * closes the older splits with nothing to answer and gives the named one its event: the split he is shown is the oldest open one, and every press
 * acts on it. `sure`: he said "No split, I am sure", which answers the question of an IB run's recorded split. With another denied record left
 * it closes the confirmed one too, and the refusal names that other; the run stays paused. `shown`: the split's day that press showed (a page or a
 * message read before another press shows an older one); no other split is confirmed by it. Inside the run lock.
 */
async function resumeLocked(deps: ResumeDeps, run: SplitPauseRun, sure: boolean, shown: ISODate | null): Promise<ResumeAnswer | null> {
  const { repos } = deps
  const today = deps.today()
  const now = nyNowOf(deps)
  const { hold, first } = await askedSplit(repos, run, today)
  const confirming = sure && run.strategy === 'ib'
  const confirmed = confirming && hold?.found === 'recorded' ? hold.effectiveOn : null
  const was = run.status === 'paused' ? 'paused' : 'active'
  if (confirmed !== null && shown !== null && !near(confirmed, shown)) {
    return await deniesSplit(repos, run.id, shown) ? refusal(hold!) : { kind: 'refused', code: 'split-not-held' }
  }
  const close = (effectiveOn: ISODate, closedBy: 'resumed' | 'answered' | 'gone', split: Pick<SplitEventRow, 'found' | 'numerator' | 'denominator'>) =>
    repos.splitEventRepo.close(run.id, effectiveOn, {
      closedBy, at: now.at, found: split.found, numerator: split.numerator, denominator: split.denominator, activate: false,
    })
  const closeAsResumed = async (split: OpenSplit, firstOn: ISODate, events: readonly SplitEventRow[]) => {
    const own = eventsOfSplit(events, firstOn)
    const left = own.filter((e) => e.closedAt === null)
    const targets = left.length > 0 ? left : own.slice(0, 1)
    // A split found with no event of the run gets one: without it the next check would stop the run for it again.
    if (targets.length === 0) {
      const { effectiveOn, found, numerator, denominator, seen } = split
      await repos.splitEventRepo.put({
        runId: run.id, effectiveOn, found, numerator, denominator, seen, was, openedAt: now.at,
        toldAt: null, askedAt: null, voidedIds: [], ordersWait: false, hadFills: false, closedAt: now.at, closedBy: 'resumed',
      })
    }
    for (const e of targets) await close(e.effectiveOn, 'resumed', split)
  }
  /** Closes the open splits as resumed, oldest first, up to the first with a question (`confirmed`'s counts as none), which it answers. */
  const closeUnasked = async (): Promise<OpenSplit | null> => {
    for (let round = 0; ; round++) {
      const { open, first: firstOn, events, answers } = await openSplitFor(repos, run, today)
      if (open === null) return null
      const corrections = run.strategy === 'ib' ? await repos.ibCorrectionRepo.listForRun(run.id) : []
      if (hasQuestion(run.strategy, open, answers, corrections) && open.effectiveOn !== confirmed) return open
      // The run stays paused, and what was closed so far stays closed.
      if (round === MAX_ROUNDS) {
        console.error('resume: a split is still open after the last round:', { runId: run.id, effectiveOn: open.effectiveOn, found: open.found, first: firstOn })
        throw new Error(`resume: run ${run.id}, the split of ${open.effectiveOn} is found again after ${MAX_ROUNDS} closes`)
      }
      await closeAsResumed(open, firstOn!, events)
    }
  }
  /** The refusal, with the named split's event: it gets it at once, so that an IB "no split" is not refused `ib-no-split-hold` until the next pass. */
  const refuse = async (split: OpenSplit): Promise<ResumeAnswer> => {
    const events = await repos.splitEventRepo.listForRun(run.id)
    if (!events.some((e) => e.closedAt === null && near(e.effectiveOn, split.effectiveOn))) {
      // MR and VR as a pass writes it. IB bare: nothing went out since the run stopped, and a day mark would say a list was voided.
      if (run.strategy !== 'ib') await pauseForSplitLocked(repos, run, split, now)
      else {
        const { effectiveOn, found, numerator, denominator, seen } = split
        await repos.splitEventRepo.open({ runId: run.id, effectiveOn, found, numerator, denominator, seen, was, hadFills: false, at: now.at })
      }
    }
    return refusal(split)
  }

  if (hold !== null) {
    const asked = confirmed === null ? hold : await otherQuestion(repos, run, today, confirmed)
    if (asked !== null) {
      if (confirmed !== null) {
        // A question of another kind: nothing is changed.
        if (asked.found !== 'recorded') return refusal(asked)
        // Another denied record: this one is closed now, so that the next press confirms that one.
        await closeAsResumed(hold, first!, await repos.splitEventRepo.listForRun(run.id))
      }
      await closeUnasked()
      return refuse(asked)
    }
  } else if (confirming && !(await (shown === null ? stillDenied(repos, run.id) : deniesSplit(repos, run.id, shown)))) {
    const ib = (await repos.ibRunRepo.get(run.id))!
    return { kind: 'refused', code: 'split-counted', shares: await ibShares(ib, repos, now) }
  }

  const late = await closeUnasked()
  // A split recorded since the first look.
  if (late !== null) return refuse(late)
  // Open events that nothing is found for any more. Not `resumed`, which would hide a record that comes later.
  const answers = await repos.runSplitRepo.listForRun(run.id)
  const corrections = run.strategy === 'ib' ? await repos.ibCorrectionRepo.listForRun(run.id) : []
  for (const e of await repos.splitEventRepo.listForRun(run.id)) {
    if (e.closedAt === null) await close(e.effectiveOn, answeredWithFigures(run.strategy, e.effectiveOn, answers, corrections) ? 'answered' : 'gone', e)
  }
  await setActive(deps, run, now)
  return null
}

const unresumable = (run: SplitPauseRun | null): ResumeAnswer | null => {
  if (run === null) return { kind: 'not-found' }
  if (run.status === 'closed') return { kind: 'closed' }
  return run.status === 'active' ? { kind: 'active' } : null
}

async function sendAfter(hooks: SplitHooks, runId: number, owed: boolean): Promise<TodayAnswer> {
  try {
    return await hooks.sendToday(runId, owed)
  } catch (e) {
    console.error('resume: sending today\'s orders failed:', { runId }, String(e))
    return { kind: 'none', why: 'failed' }
  }
}

async function resume(deps: ResumeDeps, runId: number, sure: boolean, shown: ISODate | null): Promise<ResumeAnswer> {
  const listed = await pauseRunOf(deps.repos, runId)
  const early = unresumable(listed)
  if (early !== null) return early
  try {
    await deps.splitHooks.look(listed!.ticker)
  } catch (e) {
    console.error('resume: the look at the price failed:', { runId, ticker: listed!.ticker }, String(e))
  }
  let owed = false
  const refused = await withRunLock(runId, async () => {
    const run = await pauseRunOf(deps.repos, runId)
    const no = unresumable(run)
    if (no !== null) return no
    // Read while the run is still paused: once it is active, the morning job can send an owed ladder before `sendAfter` does.
    owed = await ladderWaits(deps.repos, runId)
    return resumeLocked(deps, run!, sure, shown)
  })
  if (refused !== null) return refused
  return { kind: 'resumed', today: await sendAfter(deps.splitHooks, runId, owed) }
}

/**
 * The only way to resume a run, of any strategy: looks at the price, then under the run lock refuses while a split has no answer, else closes
 * its splits and makes it active, then sends today's orders. Takes the run lock, so call it outside one.
 */
export function resumeRun(deps: ResumeDeps, runId: number): Promise<ResumeAnswer> {
  return resume(deps, runId, false, null)
}

/**
 * IB, a record after his "no split": [No split, I am sure]. A `split-unanswered` refusal whose split is `recorded` is another denied record:
 * the one he confirmed is closed, and this one waits for the next press (`split-pause-one-more`). `shown`: the split's day the press showed.
 */
export function confirmNoSplit(deps: ResumeDeps, runId: number, shown?: ISODate): Promise<ResumeAnswer> {
  return resume(deps, runId, true, shown ?? null)
}

/**
 * IB, the same: [Count the split]. Removes the "no split"; the run counts the record and stays paused. Any other refusal of
 * `removeIbSplitAnswer` is thrown as it is (a `DomainError`: the books check without the "no split", `ib-run-closed-after`), and the caller
 * answers it as the corrections route does. `shown`: as in `confirmNoSplit`; another split's "no split" is not removed.
 */
export async function countSplit(
  deps: ResumeDeps, runId: number, shown?: ISODate,
): Promise<{ kind: 'counted'; shares: number } | { kind: 'refused'; code: 'ib-cycle-closed' | 'split-not-held' } | { kind: 'not-found' }> {
  const { repos } = deps
  const notHeld = { kind: 'refused', code: 'split-not-held' } as const
  const run = await pauseRunOf(repos, runId)
  if (run === null) return { kind: 'not-found' }
  const ib = await repos.ibRunRepo.get(runId)
  const { hold } = await askedSplit(repos, run, deps.today())
  // A recorded split of an IB run asks only after a "no split" of its day.
  if (ib === null || hold === null || hold.found !== 'recorded' || (shown !== undefined && !near(hold.effectiveOn, shown))) return notHeld
  // Both reads are outside the lock: a second press can have removed it in between, or before the lock below.
  const denial = splitAnswerOn(await repos.ibCorrectionRepo.listForRun(runId), hold.effectiveOn)
  if (denial === null) return notHeld
  const now = nyNowOf(deps)
  try {
    await removeIbSplitAnswer(ib, denial.id, { repos, now })
  } catch (e) {
    if (e instanceof IbNotFoundError) return notHeld
    if (e instanceof DomainError && e.kind === 'ib-cycle-closed') return { kind: 'refused', code: 'ib-cycle-closed' }
    throw e
  }
  return { kind: 'counted', shares: await withRunLock(runId, () => ibShares(ib, repos, now)) }
}

/** Late-bound hooks for main.ts: the routes are built before the day dependencies, and a call made before `ready` waits for them. */
export function lateSplitHooks(): { hooks: SplitHooks; ready(h: SplitHooks): void } {
  let resolve!: (h: SplitHooks) => void
  const late = new Promise<SplitHooks>((r) => { resolve = r })
  return {
    hooks: { look: (ticker) => late.then((h) => h.look(ticker)), sendToday: (runId, owed) => late.then((h) => h.sendToday(runId, owed)) },
    ready: (h) => resolve(h),
  }
}
