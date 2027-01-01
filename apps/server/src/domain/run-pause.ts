import type { ISODate } from '@st/core'
import { markCancelledLocked, type IbCancelLogged } from './ib/cancel-day'
import { orderDay, type NyNow } from './ib/order-day'
import type { IbHoldEvidence } from './ib/repo-types'
import { cycleAssumes } from './ib/split-cycles-rule'
import { openSplitHold } from './ib/split-hold-rule'
import type { SplitEventRow, SplitEventWrite } from './run-split-types'
import { fillsAfter } from './run-split-view'
import { near, sameRatio } from './split-calendar'
import { hasQuestion, type OpenSplit, type OpenSplitRead, type SplitPauseRun } from './split-open'
import type { SplitPauseRepos, TellWhat } from './split-pause-types'

export interface PauseWritten {
  event: SplitEventRow | null; tell: TellWhat | null; cancelled: IbCancelLogged | null
  /** The ratio the event had before this write, when it was told with it and has another now. */
  ratioWas: { numerator: number; denominator: number } | null
}

const ofDayOrLast = (events: readonly SplitEventRow[], day: ISODate): SplitEventRow | undefined =>
  events.find((e) => e.effectiveOn === day) ?? events.at(-1)

/** Whether the finding is not what the open event says: another day or finding, or a ratio that it does not have. */
const isNews = (e: SplitEventRow, open: OpenSplit): boolean => e.effectiveOn !== open.effectiveOn || e.found !== open.found
  || (open.numerator !== null && (e.numerator !== open.numerator || e.denominator !== open.denominator))

function ratioBefore(e: SplitEventRow | undefined, open: OpenSplit): PauseWritten['ratioWas'] {
  // A closed event's ratio is one he went on with; an open one's he has only heard once it was told.
  if (e === undefined || (e.toldAt === null && e.closedAt === null)) return null
  if (e.numerator === null || e.denominator === null || open.numerator === null || open.denominator === null) return null
  const was = { numerator: e.numerator, denominator: e.denominator }
  return sameRatio(was, { numerator: open.numerator, denominator: open.denominator }, 0) ? null : was
}

/** The hold that goes with an IB event; undefined when the run's open holds already say it. `from`: the first day with no orders. */
async function ibHoldOf(repos: SplitPauseRepos, runId: number, open: OpenSplit, from: ISODate): Promise<SplitEventWrite['ibHold']> {
  const holds = await repos.ibHoldRepo.listForRun(runId)
  const suspicion = openSplitHold(holds)
  if (open.found === 'jump' || open.found === 'missing') {
    if (suspicion !== null) return undefined
    // `holdSplitOn` reads the trigger: a `premarket` hold is of its own day, every other of the trading day before.
    const as: IbHoldEvidence = open.found === 'missing'
      ? { splitTrigger: 'missing', priceBefore: null, priceAfter: null }
      : { splitTrigger: open.effectiveOn === from ? 'premarket' : 'closes', priceBefore: open.seen?.before ?? null, priceAfter: open.seen?.after ?? null }
    return { from, as }
  }
  if (suspicion !== null) return open.found === 'recorded' || open.found === 'removed' ? 'to-owner' : undefined
  return holds.some((h) => h.toDate === null) ? undefined : { from, as: 'owner' }
}

/** Writes the event, pauses an active run and voids what can still fill today; answers IB's logged cancel. */
async function writeLocked(
  repos: SplitPauseRepos, run: SplitPauseRun, open: OpenSplit, now: NyNow, standing: SplitEventRow | undefined,
): Promise<IbCancelLogged | null> {
  const from = orderDay(now)
  const stillFills = from === now.today
  const event: SplitEventWrite = {
    runId: run.id, effectiveOn: open.effectiveOn, found: open.found, numerator: open.numerator, denominator: open.denominator, seen: open.seen,
    was: run.status === 'paused' ? 'paused' : 'active', at: now.at,
    hadFills: run.strategy !== 'ib' && (await fillsAfter(repos, { ...run, strategy: run.strategy }, open.effectiveOn)).length > 0,
    ...(standing !== undefined && standing.effectiveOn !== open.effectiveOn ? { movesFrom: standing.effectiveOn } : {}),
    ...(run.strategy === 'mr' && stillFills ? { voidMrDay: now.today } : {}),
  }
  if (run.strategy === 'ib') {
    event.ibHold = await ibHoldOf(repos, run.id, open, from)
    if (stillFills) return markCancelledLocked(repos, run.id, now.today, { cause: 'split', splitOn: open.effectiveOn }, undefined, { event })
  }
  await repos.splitEventRepo.open(event)
  return null
}

/**
 * Call under the run lock, with the run as read under it and a split that is not closed for it. Writes the run's event when there is none, when
 * the finding changed or when the run is active, and says what the owner is owed: `tell` null for nothing.
 */
export async function pauseForSplitLocked(repos: SplitPauseRepos, run: SplitPauseRun, open: OpenSplit, now: NyNow): Promise<PauseWritten> {
  const [listed, answers] = await Promise.all([repos.splitEventRepo.listForRun(run.id), repos.runSplitRepo.listForRun(run.id)])
  const ofSplit = listed.filter((e) => near(e.effectiveOn, open.effectiveOn))
  const standing = ofDayOrLast(ofSplit.filter((e) => e.closedAt === null), open.effectiveOn)
  const ratioWas = ratioBefore(standing ?? ofDayOrLast(ofSplit, open.effectiveOn), open)
  let event = standing
  let cancelled: IbCancelLogged | null = null
  if (event === undefined || run.status === 'active' || isNews(event, open)) {
    cancelled = await writeLocked(repos, run, open, now, standing)
    event = (await repos.splitEventRepo.listForRun(run.id)).find((e) => e.effectiveOn === open.effectiveOn)!
    // Paused once more, a day voided now, or an IB count that changed (MR and VR are only asked again): the message he had is no longer enough.
    const again = run.status === 'active' || cancelled !== null || (open.found === 'removed' && standing?.found !== 'removed')
      || (run.strategy === 'ib' && ratioWas !== null)
    if (again && event.toldAt !== null) {
      await repos.splitEventRepo.setTold(run.id, event.effectiveOn, null)
      await repos.splitEventRepo.setAsked(run.id, event.effectiveOn, null)
      event = { ...event, toldAt: null, askedAt: null }
    }
  }
  const recordedNow = run.strategy === 'ib' && standing !== undefined && standing.found !== 'recorded' && event.found === 'recorded'
  const unasked = run.strategy !== 'ib' && event.askedAt === null && hasQuestion(run.strategy, open, answers, [])
  const tell = event.toldAt === null || ratioWas !== null ? 'pause' : recordedNow ? 'recorded' : unasked ? 'pause' : null
  return { event, tell, cancelled, ratioWas }
}

/**
 * Call under the run lock, with what `openSplitFor` just answered. An open event that nothing holds any more is closed as `gone`: no split is open,
 * or only one of a later time. An IB run counted a split that was recorded and then removed, so its event becomes `removed` and stays open.
 * Answers what the owner is owed; a run that was not paused hears nothing of a split that is gone.
 */
export async function endGoneLocked(repos: SplitPauseRepos, run: SplitPauseRun, read: OpenSplitRead, now: NyNow): Promise<PauseWritten[]> {
  const { open, splits } = read
  const held = (e: SplitEventRow) => open !== null && (open.effectiveOn < e.effectiveOn || near(open.effectiveOn, e.effectiveOn))
  const owed: PauseWritten[] = []
  for (const e of read.events) {
    if (e.closedAt !== null || held(e)) continue
    if (run.strategy === 'ib' && e.found === 'recorded' && !splits.some((s) => near(s.effectiveOn, e.effectiveOn))
      && cycleAssumes(await repos.ibCycleRepo.latest(run.id), e.effectiveOn)) {
      owed.push(await pauseForSplitLocked(repos, run, {
        effectiveOn: e.effectiveOn, found: 'removed', numerator: e.numerator, denominator: e.denominator, recorded: false, source: 'owner', seen: null,
      }, now))
      continue
    }
    await repos.splitEventRepo.close(run.id, e.effectiveOn, { closedBy: 'gone', at: now.at })
    const event = { ...e, closedAt: now.at, closedBy: 'gone' as const }
    if (run.status === 'paused') owed.push({ event, tell: 'gone', cancelled: null, ratioWas: null })
  }
  return owed
}
