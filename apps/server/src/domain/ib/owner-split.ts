import { isTradingDay } from '@st/calendar'
import { DomainError, type ISODate } from '@st/core'
import { MAX_SPLIT_PART, normalizeSplitRatio } from '@st/market-data'
import type { NewPriceSplit, PriceSplitRow } from '../repo-types'
import { guardCycleEnd, horizonOf } from './cycle-end'
import { parseNote, releaseSplitHold, wouldBeCorrection } from './corrections'
import { beginWrite, checkWrite, endWrite, isIsoDate, landing } from './entry'
import type { IbParts } from './load'
import type { IbClosing, IbRunRow, NewIbCorrection } from './repo-types'
import { brokenBy, liveParts, refusedUntilSettled, releaseExplainedSiblings, type IbSplitDeps } from './split-others'
import { splitStates } from './splits'
import { withTickerLocks } from './ticker-locks'
import { IbSplitOthersError, type IbWriteAccept } from './write-errors'

export type { IbSplitDeps } from './split-others'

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

/** Stores the answer to a split just recorded. When it cannot be stored the record is removed again and the insert's error is thrown on. */
async function insertAnswer(entry: NewIbCorrection, split: NewPriceSplit, repos: IbSplitDeps['repos'], closing: IbClosing | undefined): Promise<number> {
  try {
    return await repos.ibCorrectionRepo.insert(entry, closing)
  } catch (e) {
    await repos.priceSplitRepo.removeOwner(split.ticker, split.effectiveOn)
      .catch((undo) => console.error('owner split not removed after its correction could not be stored:', split.ticker, split.effectiveOn, String(undo)))
    throw e
  }
}

/**
 * Records the owner's split for the run's ticker and answers it for this run with a split correction: that correction's id, `applied` true.
 * A split, manual or no-split correction the run already has on that day stays its answer: no correction is added, that one's id comes back
 * and `applied` is false, because the ratio typed here does not reach the run's books until that answer is taken back.
 * Every IB run on the ticker is locked (`withTickerLocks`), so a fill or an answer booked on another run waits for the check; the other live
 * runs are read under their locks and one that passes before the split and fails with it refuses the entry (`ib-split-breaks-run`, naming them).
 */
export function enterIbSplit(run: IbRunRow, body: unknown, deps: IbSplitDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<{ id: number; applied: boolean }> {
  return withTickerLocks(run.ticker, [run.id], deps.repos, async (onTicker) => {
    const { run: current, parts, target, ended } = await beginWrite(run, deps)
    const { effectiveOn, numerator, denominator, note } = parseOwnerSplit(body, deps.now.today)
    const latest = landing(parts, effectiveOn, null, ended)
    if (parts.priceSplits.some((s) => s.effectiveOn === effectiveOn)) throw new DomainError('ib-split-recorded')
    const split: NewPriceSplit = { ticker: current.ticker, effectiveOn, numerator, denominator }
    const entry: NewIbCorrection = {
      runId: run.id, kind: 'split', effectiveOn, ratioNum: numerator, ratioDen: denominator, shares: null, avgPrice: null, amountCents: null, note,
    }
    // The books are checked with the split recorded and answered, as they will be read after the writes.
    const withSplit = (splits: PriceSplitRow[]): PriceSplitRow[] => [...splits, { ...split, source: 'owner', recordedAt: '' }]
    const recorded: IbParts = { ...parts, priceSplits: withSplit(parts.priceSplits) }
    const answeredBy = splitStates(recorded, parts.corrections).find((s) => s.effectiveOn === effectiveOn)?.correctionId ?? null
    const then: IbParts = answeredBy === null ? { ...recorded, corrections: [...parts.corrections, wouldBeCorrection(entry)] } : recorded
    // A refusal the owner clears on this run (`ib-settle-first`, `ib-split-answer-first`) waits until the other runs have been checked: theirs is the one that stays.
    const heldBack = refusedUntilSettled(() => checkWrite(parts, then, latest, effectiveOn, target))
    // Every other live run on the ticker will assume the split, or read it through the answer it already has for that day.
    const others = onTicker.filter((r) => r.id !== run.id)
    // Only the removal and the merge check `endedBy`: an entry cannot end another run's cycle by itself, because that run assumes the owner's
    // split and an end that rests on an unanswered split is no end (the run waits).
    const broken = brokenBy(await liveParts(others, deps.repos, target), (p) => ({ ...p, priceSplits: withSplit(p.priceSplits) }), target)
    if (broken.length > 0) throw new IbSplitOthersError('ib-split-breaks-run', broken)
    if (heldBack !== null) throw heldBack
    // The end is judged before anything is recorded; only a split this run takes as its answer can end its cycle.
    const closing = answeredBy === null ? guardCycleEnd(run, then, latest, horizonOf(target, [effectiveOn]), null, accept) : undefined
    // False when another writer recorded a split for that day after the parts were read.
    if (!(await deps.repos.priceSplitRepo.recordOwner(split)).recorded) throw new DomainError('ib-split-recorded')
    const id = answeredBy ?? (await insertAnswer(entry, split, deps.repos, closing))
    await releaseSplitHold(current, deps, effectiveOn)
    await releaseExplainedSiblings(others, deps, effectiveOn)
    await endWrite(current, deps, target)
    return { id, applied: answeredBy === null }
  })
}
