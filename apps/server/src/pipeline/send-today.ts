import { pauseDepsOf } from '../domain/split-pause-types'
import { pauseRunOf } from '../domain/split-open'
import type { TodayAnswer } from '../domain/today-answer'
import { sendIbToday } from '../wire/ib-send-today'
import type { DayDeps } from './day'
import { sendMrToday } from './mr-send-today'
import { sendVrToday } from './vr-send-today'

/** Sends the run's orders of today again, by its strategy; a throw becomes `failed`. `owed` is `sendMrToday`'s and `sendVrToday`'s. Takes the run lock, so call it outside one. */
export async function sendToday(deps: DayDeps, runId: number, owed = false): Promise<TodayAnswer> {
  try {
    const run = await pauseRunOf(deps.repos, runId)
    if (run === null) return { kind: 'none', why: 'inactive' }
    if (run.strategy === 'mr') return await sendMrToday(deps, runId, owed)
    if (run.strategy === 'vr') return await sendVrToday(deps, runId, owed)
    return await sendIbToday(pauseDepsOf(deps), runId)
  } catch (e) {
    console.error('sending today\'s orders failed:', { runId }, String(e))
    return { kind: 'none', why: 'failed' }
  }
}
