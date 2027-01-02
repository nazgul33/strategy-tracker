import { isTradingDay } from '@st/calendar'
import { DomainError, isIsoDate, type ISODate } from '@st/core'
import { MAX_SPLIT_PART, normalizeSplitRatio } from '@st/market-data'
import type { NewPriceSplit, PriceSplitRow } from '../repo-types'
import { near, sameRatio } from '../split-calendar'
import { refuseClosed } from './closed'
import { guardCycleEnd, horizonOf } from './cycle-end'
import { nextCycleAt, refuseEndMorning } from './cycles'
import { closeAnsweredEvent, parseNote, wouldBeCorrection } from './corrections'
import { beginWrite, checkWrite, endMorningOfSlice, endWrite, landing } from './entry'
import type { IbParts } from './load'
import { replaceableAnswer } from './replaceable-answer'
import type { IbCorrectionRow, IbRunRow, NewIbCorrection } from './repo-types'
import { sliceOf } from './slice'
import { brokenBy, isLive, partsOn, refusedUntilSettled, type IbSplitDeps } from './split-others'
import { splitAnswerOn } from './splits'
import { withTickerLocks } from './ticker-locks'
import { IbAnswerExistsError, IbSplitOthersError, IbSplitTooEarlyError, type IbExistingAnswer, type IbWriteAccept } from './write-errors'

export type { IbSplitDeps } from './split-others'
export { replaceableAnswer }

const isRatioPart = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_SPLIT_PART

/** The ratio comes back in lowest terms. */
function parseOwnerSplit(body: any, today: ISODate): { effectiveOn: ISODate; numerator: number; denominator: number; note: string | null } {
  const effectiveOn = body?.effectiveOn
  if (!isIsoDate(effectiveOn)) throw new DomainError('invalid-date')
  if (effectiveOn > today) throw new DomainError('correction-date-in-future')
  // A split dated a day the market is closed would sit next to the provider's later report of the true day and count twice.
  if (!isTradingDay(effectiveOn)) throw new DomainError('ib-split-not-trading-day')
  const ratio = isRatioPart(body.ratioNum) && isRatioPart(body.ratioDen) ? normalizeSplitRatio(body.ratioNum, body.ratioDen) : null
  if (ratio === null) throw new DomainError('invalid-ratio')
  return { effectiveOn, ...ratio, note: parseNote(body.note) }
}

/** The run's bound: the first fill date of its latest cycle's shown books, else that cycle's start; through the pure view when the cycle ended (null: no funds for a next). */
function boundOf(parts: IbParts): ISODate | null {
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return null
  const slice = sliceOf(parts, cycle)
  const morning = endMorningOfSlice(slice, parts.assumeBefore)
  if (morning !== null) {
    const view = nextCycleAt(parts, cycle, morning)
    if (!view.waiting) return view.next === null ? null : view.next.startDate
  }
  return slice.fills.map((f) => f.filledOn).sort()[0] ?? cycle.startDate
}

/**
 * The smallest bound among the runs: a run's bound is the first fill date of its latest cycle's shown books (booked fills and the assumed fills
 * that count), else that cycle's start. A latest cycle the replay to the order day finds ended on M counts from M when `nextCycleAt` answers a
 * next cycle (the one a read would open; nothing is written), as it is while its end waits on an assumption, and not at all when it ended with
 * no funds for a next. A replay that throws a `RangeError` (a cycle that starts after the order day, say) finds no end. Null when no run counts.
 */
export function earliestSplitDay(runs: readonly IbParts[]): ISODate | null {
  return runs.reduce<ISODate | null>((earliest, parts) => {
    const bound = boundOf(parts)
    return bound !== null && (earliest === null || bound < earliest) ? bound : earliest
  }, null)
}

/** The answer as the 409 names it. */
const existingOf = (a: IbCorrectionRow, kind: IbExistingAnswer['kind']): IbExistingAnswer => ({
  id: a.id, kind, effectiveOn: a.effectiveOn, ratioNum: a.ratioNum, ratioDen: a.ratioDen, shares: a.shares, avgPrice: a.avgPrice, amountCents: a.amountCents,
})

/**
 * Records the owner's split for the run's ticker and answers it for this run with a split correction: that correction's id, `applied` true.
 * The run's open split event closes with it (`closeAnsweredEvent`); the other runs are left to `openSplitEvents`, which the caller runs.
 * A split, manual or no-split correction the run already has on that day is named in a 409 (`ib-split-answer-exists`) and replaced, in the
 * same transaction as the record, when the entry repeats with `replaceAnswer` set to its id (`replaced`); an owner's entry next to a recorded
 * provider's split of the same ratio is refused (`ib-split-near-recorded`: the owner answers that split instead).
 * Every IB run on the ticker is locked (`withTickerLocks`), so a fill or an answer booked on another run waits for the check; the other live
 * runs are read under their locks and one that passes before the split and fails with it refuses the entry (`ib-split-breaks-run`, naming them).
 * A date before `earliestSplitDay` of the entering run and the other live runs is refused (`ib-split-before-fills`, naming that day).
 */
export function enterIbSplit(
  run: IbRunRow, body: unknown, deps: IbSplitDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>,
): Promise<{ id: number; applied: true; replaced: number | null }> {
  return withTickerLocks(run.ticker, [run.id], deps.repos, async (onTicker) => {
    const { run: current, parts, target, ended } = await beginWrite(run, deps)
    refuseClosed(current)
    const { effectiveOn, numerator, denominator, note } = parseOwnerSplit(body, deps.now.today)
    const latest = landing(parts, effectiveOn, null, ended)
    refuseEndMorning(parts, 'split', effectiveOn)
    const others = onTicker.filter((r) => r.id !== run.id)
    const otherParts = await partsOn(others, deps.repos, target, effectiveOn)
    // The bound stays a bound of the live runs: a closed run counted for this day does not lower it.
    const earliest = earliestSplitDay([parts, ...otherParts.filter((p) => isLive(p.run))])
    if (earliest !== null && effectiveOn < earliest) throw new IbSplitTooEarlyError(earliest)
    if (parts.priceSplits.some((s) => s.effectiveOn === effectiveOn)) throw new DomainError('ib-split-recorded')
    if (parts.priceSplits.some((s) => s.source === 'provider' && near(effectiveOn, s.effectiveOn) && sameRatio({ numerator, denominator }, s, 0))) {
      throw new DomainError('ib-split-near-recorded')
    }
    const earlier = splitAnswerOn(parts.corrections, effectiveOn)
    const old = earlier === null ? null : parts.corrections.find((c) => c.id === earlier.id)!
    if (old !== null && (body as { replaceAnswer?: unknown }).replaceAnswer !== old.id) throw new IbAnswerExistsError(existingOf(old, earlier!.kind))
    if (old !== null && !replaceableAnswer(parts, old, ended)) throw new DomainError('ib-cycle-closed')
    const split: NewPriceSplit = { ticker: current.ticker, effectiveOn, numerator, denominator }
    const entry: NewIbCorrection = {
      runId: run.id, kind: 'split', effectiveOn, ratioNum: numerator, ratioDen: denominator, shares: null, avgPrice: null, amountCents: null, note,
    }
    // The books are checked with the old answer gone and the split recorded and answered, as they will be read after the writes.
    const withSplit = (splits: PriceSplitRow[]): PriceSplitRow[] => [...splits, { ...split, source: 'owner', recordedAt: '' }]
    const then: IbParts = {
      ...parts, priceSplits: withSplit(parts.priceSplits), corrections: [...parts.corrections.filter((c) => c.id !== old?.id), wouldBeCorrection(entry)],
    }
    // A refusal the owner clears on this run (`ib-settle-first`, `ib-split-answer-first`) waits until the other runs have been checked: theirs is the one that stays.
    const heldBack = refusedUntilSettled(() => checkWrite(parts, then, latest, effectiveOn, target))
    // Every other run on the ticker that counts on the split's day (a closed run up to its close date) will assume the split, or read it through the answer it already has for that day.
    // Only the removal and the merge check `endedBy`: an entry cannot end another run's cycle by itself, because that run assumes the owner's
    // split and an end that rests on an unanswered split is no end (the run waits).
    const broken = brokenBy(otherParts, (p) => ({ ...p, priceSplits: withSplit(p.priceSplits) }), target, effectiveOn)
    if (broken.length > 0) throw new IbSplitOthersError('ib-split-breaks-run', broken)
    if (heldBack !== null) throw heldBack
    const closing = guardCycleEnd(run, then, latest, horizonOf(target, [effectiveOn]), null, accept)
    // One transaction: the owner's row, the answer it replaces, the new answer and the closing. Not recorded: another writer recorded a split
    // for that day after the parts were read.
    const written = await deps.repos.priceSplitRepo.recordOwner(split, { entry, replaceId: old?.id ?? null, closing })
    if (!written.recorded || written.correctionId === null) throw new DomainError('ib-split-recorded')
    await closeAnsweredEvent(deps.repos, current, 'split', effectiveOn, deps.now)
    await endWrite(current, deps, target)
    return { id: written.correctionId, applied: true, replaced: old?.id ?? null }
  })
}
