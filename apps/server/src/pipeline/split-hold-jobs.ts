import { normTicker } from '../db/repos-bars'
import type { NewPriceSplit } from '../domain/repo-types'
import { findSplitRun, type SplitRunRef } from '../domain/run-split-answer'
import type { RecordedContext } from '../market/splits'
import type { DayDeps } from './day'
import { planMrToday } from './mr-send-today'
import { holdStep } from './split-hold-step'
import { sendVrLadderAgain } from './vr-send-today'

/**
 * The recorder's step after a split is recorded, whatever `ctx.announce` says (a quietly recorded split holds runs too): every active or paused
 * MR and VR run on the ticker is asked its question, or answered by itself when it holds no shares (`holdStep`). A run whose step fails is
 * logged and the others go on; never throws. A mean reversion run answered by itself has the day planned again (`planMrToday`, the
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
          if (step.auto !== undefined && strategy === 'mr') await planMrToday(deps, r.id)
        } catch (e) {
          console.error('[splits] split hold start failed:', { runId: r.id, ticker }, String(e))
        }
      }
    }
  }
}

/** What follows a stored split answer for a run of either strategy: MR's orders planned, VR's cycle message sent again. Nothing for an unknown run. A throw goes to the caller. */
export function makeAfterSplitAnswer(deps: DayDeps): (runId: number) => Promise<void> {
  return async (runId) => {
    const run: SplitRunRef | null = await findSplitRun(deps.repos, runId)
    if (run === null) return
    if (run.strategy === 'mr') await planMrToday(deps, runId)
    else await sendVrLadderAgain(deps, runId)
  }
}
