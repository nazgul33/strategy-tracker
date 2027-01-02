import type { ISODate } from '@st/core'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import { planOfState } from '../domain/ib/plan-state'
import type { IbCorrectionRow, IbDayPartFull, IbRunRow } from '../domain/ib/repo-types'
import { splitAnswerOn } from '../domain/ib/splits'
import { normTicker } from '../domain/ticker'
import type { PriceSplitRow } from '../domain/repo-types'
import type { IbAfterWriteDeps } from './ib-after-write'
import { cancelForSplit } from './ib-day-cancel'
import { testJumpNow } from './split-jump'

/**
 * The days, on or before `day`, of the recorded splits that some part may not have been fixed on: an unanswered split it assumes with another
 * ratio; an owner's split the run answers with a ratio, recorded after the second the part was fixed (the entry writes both at once); an
 * assumed split with no row any more. A part whose state cannot be read says nothing. A recorded split a part does not assume at all is not
 * looked for: while it is open for the run, the split events of the pass void the day before this step; one that an answer of his already
 * covers is left to `cancelForSplit` of the record step.
 */
function suspectDays(parts: readonly IbDayPartFull[], splits: readonly PriceSplitRow[], corrections: readonly IbCorrectionRow[], day: ISODate): ISODate[] {
  const found = new Set<ISODate>()
  for (const part of parts) {
    const assumed = planOfState(part.stateJson, [], '[]')?.assumedSplits
    if (assumed === undefined) continue
    for (const s of splits) {
      const answer = splitAnswerOn(corrections, s.effectiveOn)
      const on = assumed.find((a) => a.effectiveOn === s.effectiveOn)
      let changed: boolean
      // No margin here: the orders sent right after an entry are fixed within a second or so of it.
      if (answer !== null) changed = s.source === 'owner' && answer.kind === 'split' && (s.recordedAtMs ?? 0) / 1000 > part.fixedAt
      else changed = on !== undefined && on.ratioNum * s.denominator !== on.ratioDen * s.numerator
      if (changed) found.add(s.effectiveOn)
    }
    for (const a of assumed) if (!splits.some((s) => s.effectiveOn === a.effectiveOn)) found.add(a.effectiveOn)
  }
  return [...found].filter((d) => d <= day).sort()
}

/** The ticker's recorded splits and whether one is still pending. */
async function tickerSplits({ repos }: IbAfterWriteDeps, ticker: string) {
  const [splits, pending] = await Promise.all([repos.priceSplitRepo.listForTicker(ticker), repos.priceSplitPendingRepo.list(ticker)])
  return { splits, pending: pending.length > 0 }
}

/**
 * Cancels the run's day when a split its parts may not have been fixed on changes it (`cancelForSplit`, whose own checks decide). With no such
 * split and none of the ticker pending, answers true: the run's price is to be tested (`testJumpNow`). With one, a cancel may have failed, and
 * the stored price would be judged against closes on another basis.
 */
async function dueForRun(
  deps: IbAfterWriteDeps, run: IbRunRow, day: ISODate, ticker: () => ReturnType<typeof tickerSplits>,
): Promise<boolean> {
  const { repos } = deps
  if ((await repos.ibDayCancelRepo.get(run.id, day)) !== null) return false
  const parts = await repos.ibDayPlanRepo.full(run.id, day)
  if (parts.length === 0) return false
  const { splits, pending } = await ticker()
  const days = suspectDays(parts, splits, await repos.ibCorrectionRepo.listForRun(run.id), day)
  for (const effectiveOn of days) {
    const cancelled = await cancelForSplit(deps, { ticker: run.ticker, effectiveOn }, 'a split found by a pass', run.id)
    if (cancelled.has(run.id)) return false
  }
  return !pending && days.length === 0
}

/**
 * A pass's step after the split events: the cancels and jump pauses that are owed, worked out from the stored rows alone, so that one whose
 * write failed, or was cut off, is done by the next pass. It looks at each active run with a part for the order day and no cancel mark, only
 * while the order day is today. A ticker's splits are read once, and its price tested once. Never throws; a run that goes wrong is logged and
 * the others go on. `only`: that run alone.
 */
export async function cancelDueDays(deps: IbAfterWriteDeps, only?: number): Promise<void> {
  try {
    const now = nyNowOf(deps)
    const day = orderDay(now)
    if (day !== now.today) return
    const read = new Map<string, ReturnType<typeof tickerSplits>>()
    const tested = new Set<string>()
    for (const run of (await deps.repos.ibRunRepo.list()).filter((r) => r.status === 'active' && (only === undefined || r.id === only))) {
      const key = normTicker(run.ticker)
      const ticker = () => {
        const known = read.get(key) ?? tickerSplits(deps, key)
        read.set(key, known)
        return known
      }
      try {
        if (!(await dueForRun(deps, run, day, ticker)) || tested.has(key)) continue
        tested.add(key)
        await testJumpNow(deps, key)
      } catch (e) {
        console.error('ib due cancel check failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('ib due cancel check failed:', String(e))
  }
}
