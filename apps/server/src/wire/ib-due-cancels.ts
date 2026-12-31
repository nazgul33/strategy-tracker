import type { ISODate } from '@st/core'
import { langOf } from '@st/telegram/i18n'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import { planOfState } from '../domain/ib/plan-state'
import type { IbCorrectionRow, IbDayPartFull, IbRunRow } from '../domain/ib/repo-types'
import { splitAnswerOn } from '../domain/ib/splits'
import { normTicker } from '../domain/ticker'
import type { PriceSplitRow } from '../domain/repo-types'
import type { IbAfterWriteDeps } from './ib-after-write'
import { cancelForSplit } from './ib-day-cancel'
import { holdSplitJumps } from './ib-split-jump'

// A split row is stamped by the database when it is inserted, before its write commits, and `fixedAt` by the app after the plan's reads: a
// split the plan did not see can be stamped a little before it.
const RECORD_BEFORE_FIX_SECONDS = 600

/**
 * The days, on or before `day`, of the recorded splits that some part may not have been fixed on: an unanswered split the part's state does
 * not assume, recorded after `RECORD_BEFORE_FIX_SECONDS` before the part was fixed, or later; an unanswered split it assumes with another
 * ratio; an owner's split the run answers with a ratio, recorded after the second the part was fixed (the entry writes both at once); an
 * assumed split with no row any more. A part whose state cannot be read says nothing.
 */
function suspectDays(parts: readonly IbDayPartFull[], splits: readonly PriceSplitRow[], corrections: readonly IbCorrectionRow[], day: ISODate): ISODate[] {
  const found = new Set<ISODate>()
  for (const part of parts) {
    const assumed = planOfState(part.stateJson, [], '[]')?.assumedSplits
    if (assumed === undefined) continue
    for (const s of splits) {
      const recordedAt = (s.recordedAtMs ?? 0) / 1000
      const answer = splitAnswerOn(corrections, s.effectiveOn)
      const on = assumed.find((a) => a.effectiveOn === s.effectiveOn)
      let changed: boolean
      // No margin here: the orders sent right after an entry are fixed within a second or so of it.
      if (answer !== null) changed = s.source === 'owner' && answer.kind === 'split' && recordedAt > part.fixedAt
      else if (on === undefined) changed = recordedAt >= part.fixedAt - RECORD_BEFORE_FIX_SECONDS
      else changed = on.ratioNum * s.denominator !== on.ratioDen * s.numerator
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
 * split and none of the ticker pending, holds the run when its stored price shows a split (`holdSplitJumps`): with one, a cancel may have
 * failed, and the stored price would be judged against closes on another basis.
 */
async function dueForRun(
  deps: IbAfterWriteDeps, run: IbRunRow, day: ISODate, ticker: () => ReturnType<typeof tickerSplits>,
): Promise<void> {
  const { repos } = deps
  if ((await repos.ibDayCancelRepo.get(run.id, day)) !== null) return
  const parts = await repos.ibDayPlanRepo.full(run.id, day)
  if (parts.length === 0) return
  const { splits, pending } = await ticker()
  const days = suspectDays(parts, splits, await repos.ibCorrectionRepo.listForRun(run.id), day)
  for (const effectiveOn of days) {
    const cancelled = await cancelForSplit(deps, { ticker: run.ticker, effectiveOn }, 'a split found by a pass', run.id)
    if (cancelled.has(run.id)) return
  }
  if (pending || days.length > 0) return
  const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }
  await holdSplitJumps({ repos, today: deps.today, now: deps.now, notify, lang: langOf(deps.lang) }, run.ticker, [run])
}

/**
 * A pass's first step: the cancels and jump holds that are owed, worked out from the stored rows alone, so that one whose write failed, or was
 * cut off, is done by the next pass. It looks at each active run with a part for the order day and no cancel mark, only while the order day is
 * today. A ticker's splits are read once. Never throws; a run that goes wrong is logged and the others go on. `only`: that run alone.
 */
export async function cancelDueDays(deps: IbAfterWriteDeps, only?: number): Promise<void> {
  try {
    const now = nyNowOf(deps)
    const day = orderDay(now)
    if (day !== now.today) return
    const read = new Map<string, ReturnType<typeof tickerSplits>>()
    for (const run of (await deps.repos.ibRunRepo.list()).filter((r) => r.status === 'active' && (only === undefined || r.id === only))) {
      const key = normTicker(run.ticker)
      const ticker = () => {
        const known = read.get(key) ?? tickerSplits(deps, key)
        read.set(key, known)
        return known
      }
      try {
        await dueForRun(deps, run, day, ticker)
      } catch (e) {
        console.error('ib due cancel check failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('ib due cancel check failed:', String(e))
  }
}
