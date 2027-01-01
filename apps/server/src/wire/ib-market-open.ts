import { isTradingDay } from '@st/calendar'
import { dayStateOf } from '../domain/ib/day-plan'
import { MORNING_PASS_AT, nyNowOf, sessionCloseOf } from '../domain/ib/order-day'
import type { DayDeps } from '../pipeline/day'
import { runIbMorning } from '../pipeline/ib-day'

/**
 * `sent`: the day's close orders are fixed; `no-orders`: the pass could not fix them (its own messages say why);
 * `not-needed`: nothing to run for this run today.
 */
export type IbOpenAnswer = 'sent' | 'no-orders' | 'not-needed' | 'not-found'

const EARLY_UNTIL = '07:00'

/**
 * "The market is open": the owner's word that today trades although the outside calendar says otherwise. Marks the run for today and runs
 * one pass of the job for it alone, never a `final` one. It writes nothing itself but the mark. A run that is not active, a cancelled day,
 * a day the app's calendar does not trade, one before its first pass (`MORNING_PASS_AT`) and one past its close get no mark and no pass; a day whose close orders are fixed already
 * answers `sent` and sends nothing.
 */
export async function openMarket(deps: DayDeps, runId: number): Promise<IbOpenAnswer> {
  const { repos } = deps
  const { today, time } = nyNowOf(deps)
  const run = await repos.ibRunRepo.get(runId)
  if (!run) return 'not-found'
  if (run.status !== 'active' || !isTradingDay(today) || time < MORNING_PASS_AT || time >= sessionCloseOf(today)) return 'not-needed'
  const state = await dayStateOf(repos, runId, today)
  if (state.cancelled) return 'not-needed'
  if (state.close) return 'sent'
  await repos.ibDayNoticeRepo.put(runId, today, 'market-open')
  await runIbMorning(deps, { kind: time < EARLY_UNTIL ? 'early' : 'retry', only: runId })
  return (await dayStateOf(repos, runId, today)).close ? 'sent' : 'no-orders'
}

/** `openMarket` for those built before the job's deps: a press made before `ready` waits for it. */
export function lateOpenMarket(): { run: (runId: number) => Promise<IbOpenAnswer>; ready: (deps: DayDeps) => void } {
  let resolve!: (deps: DayDeps) => void
  const ready = new Promise<DayDeps>((r) => { resolve = r })
  return { run: (runId) => ready.then((deps) => openMarket(deps, runId)), ready: (deps) => resolve(deps) }
}
