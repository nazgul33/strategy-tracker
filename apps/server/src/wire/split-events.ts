import { nyNowOf, type NyNow } from '../domain/ib/order-day'
import { endGoneLocked, pauseForSplitLocked, type PauseWritten } from '../domain/run-pause'
import { answerAuto } from '../domain/run-split-answer'
import { withRunLock } from '../domain/run-lock'
import { near } from '../domain/split-calendar'
import { liveRuns, openSplitFor, pauseRunOf, type OpenSplit, type OpenSplitRead, type SplitPauseRun } from '../domain/split-open'
import type { SplitPauseDeps, TellSplit, TellWhat } from '../domain/split-pause-types'
import { tellSplitEvent } from './split-tell'

type Owed = PauseWritten & { event: NonNullable<PauseWritten['event']>; tell: TellWhat }
interface Pass { run: SplitPauseRun; now: NyNow; open: OpenSplit | null; owed: Owed[] }

const isOwed = (w: PauseWritten): w is Owed => w.event !== null && w.tell !== null

/** A message that reached no chat, whatever this call wrote: of an open event, and of the newest one when the run, still paused, was answered by itself. */
async function untold(deps: SplitPauseDeps, run: SplitPauseRun, answers: OpenSplitRead['answers']): Promise<Owed[]> {
  const events = await deps.repos.splitEventRepo.listForRun(run.id)
  return events
    .filter((e) => e.toldAt === null && (e.closedAt === null || (e === events.at(-1) && e.closedBy === 'answered' && run.status === 'paused'
      && answers.some((a) => a.kind === 'auto' && near(a.effectiveOn, e.effectiveOn)))))
    .map((event) => ({ event, tell: 'pause' as const, cancelled: null, ratioWas: null }))
}

/** Under the run lock: what is found for the run, written; what the owner is owed, oldest split first. Null for a closed run. */
function passLocked(deps: SplitPauseDeps, runId: number): Promise<Pass | null> {
  return withRunLock(runId, async () => {
    const run = await pauseRunOf(deps.repos, runId)
    if (run === null || run.status === 'closed') return null
    const now = nyNowOf(deps)
    const read = await openSplitFor(deps.repos, run, now.today)
    const owed = (await endGoneLocked(deps.repos, run, read, now)).filter(isOwed)
    if (read.open !== null) owed.push(...[await pauseForSplitLocked(deps.repos, run, read.open, now)].filter(isOwed))
    const after = (await pauseRunOf(deps.repos, runId))!
    const again = (await untold(deps, after, read.answers)).filter((u) => !owed.some((o) => o.event.effectiveOn === u.event.effectiveOn))
    owed.push(...again)
    owed.sort((a, b) => (a.event.effectiveOn < b.event.effectiveOn ? -1 : 1))
    return { run: after, now, open: read.open, owed }
  })
}

/** An MR or VR run with no shares is answered by itself; it stays paused and is told, with nothing to ask. Takes the run lock (`answerAuto`). */
async function answerWithoutShares(deps: SplitPauseDeps, pass: Pass): Promise<void> {
  const { run, open, now } = pass
  if (run.strategy === 'ib' || open === null || open.numerator === null) return
  const ref = { ...run, strategy: run.strategy }
  if ((await answerAuto(deps.repos, ref, open, now.today, new Date(now.at * 1000))) === null) return
  await deps.repos.splitEventRepo.setTold(run.id, open.effectiveOn, null)
  const event = (await deps.repos.splitEventRepo.listForRun(run.id)).find((e) => e.effectiveOn === open.effectiveOn)!
  const at = pass.owed.findIndex((o) => o.event.effectiveOn === open.effectiveOn)
  const told: Owed = { event, tell: 'pause', cancelled: null, ratioWas: pass.owed[at]?.ratioWas ?? null }
  if (at < 0) pass.owed.push(told)
  else pass.owed[at] = told
}

/** With no run lock held. A cancel's send turn is let go whatever `tell` did with it. */
async function tellOwed(deps: SplitPauseDeps, run: SplitPauseRun, owed: Owed, tell: TellSplit): Promise<void> {
  try {
    await tell(deps, run, owed.event, owed.tell, owed.cancelled, owed.ratioWas)
  } catch (e) {
    console.error('[splits] split pause message failed:', { runId: run.id, effectiveOn: owed.event.effectiveOn }, String(e))
  } finally {
    owed.cancelled?.turn?.done()
  }
}

/**
 * Finds the split that stops each active or paused run, of one ticker when given, opens or updates its event, pauses the run and tells the
 * owner; an event whose split is gone is closed. Never rejects; a run that fails is logged and the others go on. Takes run locks: never call it
 * under one.
 */
export async function openSplitEvents(deps: SplitPauseDeps, ticker?: string, tell: TellSplit = tellSplitEvent): Promise<void> {
  let runs: SplitPauseRun[]
  try {
    runs = await liveRuns(deps.repos, ticker)
  } catch (e) {
    console.error('[splits] split pause: the runs could not be listed:', ticker ?? 'all', String(e))
    return
  }
  for (const { id } of runs) {
    try {
      const pass = await passLocked(deps, id)
      if (pass === null) continue
      await answerWithoutShares(deps, pass)
      for (const owed of pass.owed) await tellOwed(deps, pass.run, owed, tell)
    } catch (e) {
      console.error('[splits] split pause failed:', { runId: id }, String(e))
    }
  }
}

/**
 * For one run and a split only the caller can see (IB's missing closes). A stronger finding of the same split speaks for it, and a split he
 * resumed the run from stays closed. Never rejects; takes the run lock.
 */
export async function openRunEvent(deps: SplitPauseDeps, run: SplitPauseRun, open: OpenSplit, tell: TellSplit = tellSplitEvent): Promise<void> {
  try {
    const pass = await withRunLock(run.id, async () => {
      const current = await pauseRunOf(deps.repos, run.id)
      if (current === null || current.status === 'closed') return null
      const now = nyNowOf(deps)
      const read = await openSplitFor(deps.repos, current, now.today)
      const stronger = read.open !== null && near(read.open.effectiveOn, open.effectiveOn) ? read.open : null
      if (stronger === null && read.events.some((e) => e.closedBy === 'resumed' && near(e.effectiveOn, open.effectiveOn))) return null
      const written = await pauseForSplitLocked(deps.repos, current, stronger ?? open, now)
      return { run: (await pauseRunOf(deps.repos, run.id))!, written }
    })
    if (pass !== null && isOwed(pass.written)) await tellOwed(deps, pass.run, pass.written, tell)
  } catch (e) {
    console.error('[splits] split pause failed:', { runId: run.id }, String(e))
  }
}
