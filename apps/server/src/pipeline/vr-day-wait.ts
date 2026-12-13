import type { ISODate } from '@st/calendar'
import { cycleDue, vrBooks } from '@st/strategies/value-rebalancing'
import { CHOICE_TTL_MS } from '../domain/capture-choice'
import { loadSplitHold } from '../domain/run-split-hold'
import type { DayRepoSurface } from '../domain/repo-types'
import type { VrRunRow } from '../domain/vr/repo-types'
import { vrSplitsOf } from '../domain/vr/split-read'
import { toEngineFill } from '../domain/vr/view'
import { resolveVisionTimeoutMs } from '../wire/deps'
import type { DayDeps } from './day'

/** The room left for a read that began just before the wait: the pipeline waits for the vision time limit plus this. */
const WAIT_EXTRA_MS = 10_000

/**
 * What holds a run's cycle step: fills waiting for a decision (`waiting`), a Telegram screenshot not pinned to a run that is still unanswered
 * (`question`; it may turn into fills of any run), and a screenshot pinned to this run that is open or claimed but not taken in yet, or one not
 * pinned that is claimed (answered) and being taken in (`queued`). A screenshot pinned to another run holds nothing here.
 */
export interface HoldCauses { waiting: number; question: boolean; queued: boolean }

/** `reading: 'skip'` leaves out the claimed screenshots: their reads are in flight (counted from the claim), which the wait covers. */
export async function holdCauses(repos: DayRepoSurface, run: VrRunRow, now: Date, reading: 'hold' | 'skip' = 'hold'): Promise<HoldCauses> {
  const waiting = await repos.vrPendingRepo.countPending(run.id)
  const open = (await repos.captureChoiceRepo.listOpen(new Date(now.getTime() - CHOICE_TTL_MS))).filter((r) => reading === 'hold' || !r.claimed)
  const mine = (r: { pinnedRunId: number | null }) => r.pinnedRunId === null || r.pinnedRunId === run.id
  return {
    waiting,
    question: open.some((r) => r.pinnedRunId === null && !r.claimed),
    queued: open.some((r) => mine(r) && (r.claimed || r.pinnedRunId === run.id)),
  }
}

export const isHeld = (c: HoldCauses): boolean => c.waiting > 0 || c.question || c.queued

/**
 * Whether the run is due to roll to its next cycle or to get its cycle 1 this morning, and no hold stops it (waiting rows, photos or an
 * unanswered split). A claimed screenshot does not count here: its read is in flight, so the wait applies.
 */
async function dueToStep(repos: DayRepoSurface, run: VrRunRow, today: ISODate, now: Date): Promise<boolean> {
  if (isHeld(await holdCauses(repos, run, now, 'skip'))) return false
  const ref = { id: run.id, strategy: 'vr' as const, ticker: run.ticker, status: run.status, createdAt: run.createdAt }
  if ((await loadSplitHold(repos, ref, today)).hold !== null) return false
  const latest = await repos.vrCycleRepo.latest(run.id)
  if (latest) return latest.startDate < today && cycleDue(latest.scheduledStart, today)
  const [fills, moves, answers] = await Promise.all([repos.vrFillRepo.listForRun(run.id), repos.vrCashRepo.listForRun(run.id), repos.runSplitRepo.listForRun(run.id)])
  return vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(answers)).shares > 0
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Before the VR runs are walked: when a screenshot read is in flight and some active run is due to roll (or to get its cycle 1) and is not held,
 * waits until the read ends, at most the longer of the current vision time limit and the longest one a read in flight started with, plus 10 s; after that it goes on and logs a warning. A read that ends later is seen by
 * the next morning run. Never throws: a failed check is the same as nothing to wait for.
 */
export async function waitForReads(deps: DayDeps, runs: VrRunRow[], today: ISODate): Promise<void> {
  const inflight = deps.captureInflight
  if (!inflight || inflight.count() === 0) return
  try {
    const now = (deps.now ?? (() => new Date()))()
    let due = false
    for (const run of runs) {
      if (run.status === 'active' && await dueToStep(deps.repos, run, today, now)) { due = true; break }
    }
    if (!due) return
    const limitMs = resolveVisionTimeoutMs((await deps.repos.settingsRepo.getAll()).visionTimeoutSec)
    const capMs = Math.max(limitMs, inflight.maxLimitMs()) + WAIT_EXTRA_MS
    if (!(await inflight.waitIdle(capMs, deps.sleep ?? realSleep))) {
      console.warn('morning VR run: a screenshot read was still in flight after the wait, going on:', { inflight: inflight.count(), waitedMs: capMs })
    }
  } catch (e) {
    console.error('morning VR run: waiting for screenshot reads failed:', String(e))
  }
}
