import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { splitBand } from '@st/strategies/infinite-buying'
import { normTicker } from '../db/repos-bars'
import type { IbHoldRow } from '../domain/ib/repo-types'
import { cycleAssumes } from '../domain/ib/split-cycles-rule'
import { holdSplitOn, openSplitHold } from '../domain/ib/split-hold-rule'
import { wasOf } from '../domain/run-pause'
import { tradingDayOf } from '../domain/run-split-hold'
import { SPLIT_PAUSE_FROM, type SplitEventRow } from '../domain/run-split-types'
import { figuresAnswer } from '../domain/split-open-find'
import { liveRuns, type SplitPauseRun } from '../domain/split-open'
import type { SplitPauseRepos } from '../domain/split-pause-types'

export { SPLIT_PAUSE_FROM }

type FirstStartRepos = SplitPauseRepos & { settingsRepo: { set(k: string, v: string): Promise<void> } }

/** An event that tells nothing: what it names, he has seen. */
const toldRow = (runId: number, effectiveOn: ISODate, at: number): Omit<SplitEventRow, 'found'> => ({
  runId, effectiveOn, numerator: null, denominator: null, seen: null, was: 'active', openedAt: at, toldAt: at, askedAt: null, voidedIds: [],
  ordersWait: false, hadFills: false, closedAt: null, closedBy: null,
})

function heldEvent(runId: number, hold: IbHoldRow, at: number): SplitEventRow {
  const afterOn = holdSplitOn(hold)
  const { splitTrigger, priceBefore: before, priceAfter: after } = hold
  const jumped = splitTrigger === 'closes' || splitTrigger === 'premarket'
  const band = jumped && before != null && after != null ? splitBand(before, after) : null
  return {
    ...toldRow(runId, afterOn, at), found: jumped ? 'jump' : 'missing',
    seen: band === null ? null : { before: before!, beforeOn: prevTradingDay(afterOn), after: after!, afterOn, afterAt: null, ...band },
  }
}

/** Whether the run has counted a split of that day: IB by its cycle, MR and VR by an answer with figures or an automatic one. */
async function counted(repos: SplitPauseRepos, run: SplitPauseRun, day: ISODate): Promise<boolean> {
  if (run.strategy === 'ib') return cycleAssumes(await repos.ibCycleRepo.latest(run.id), day)
  return figuresAnswer(await repos.runSplitRepo.listForRun(run.id), day) !== undefined
}

/**
 * The first start with the split pause, while `splitPauseFrom` is absent: an IB run held for a suspected split gets its open event, and every
 * run that counted a split he entered gets a closed one, so that a removal of it is noticed. The setting is stored last and `put` leaves a
 * stored row alone, so a start that failed halfway is run again. Throws: the caller stops the start.
 */
export async function ensureSplitPause(repos: FirstStartRepos, today: ISODate, now: Date): Promise<void> {
  if (Object.prototype.hasOwnProperty.call(await repos.settingsRepo.getAll(), SPLIT_PAUSE_FROM)) return
  const at = Math.floor(now.getTime() / 1000)
  for (const run of await repos.ibRunRepo.list()) {
    if (run.status !== 'paused') continue
    const hold = openSplitHold(await repos.ibHoldRepo.listForRun(run.id))
    if (hold !== null) await repos.splitEventRepo.put(heldEvent(run.id, hold, at), 'split')
  }
  for (const run of await liveRuns(repos)) {
    const entered = (await repos.priceSplitRepo.listForTicker(normTicker(run.ticker))).filter((s) => s.source === 'owner')
    for (const split of entered) {
      const day = tradingDayOf(split.effectiveOn)
      if (!(await counted(repos, run, day))) continue
      await repos.splitEventRepo.put({
        ...toldRow(run.id, day, at), found: 'recorded', numerator: split.numerator, denominator: split.denominator,
        was: wasOf(run), closedAt: at, closedBy: 'answered',
      })
    }
  }
  await repos.settingsRepo.set(SPLIT_PAUSE_FROM, today)
}
