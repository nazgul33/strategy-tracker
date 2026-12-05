import { isTradingDay } from '@st/calendar'
import { DomainError, type ISODate } from '@st/core'
import { MAX_SPLIT_PART, normalizeSplitRatio } from '@st/market-data'
import { normTicker } from '../ticker'
import type { NewPriceSplit, PriceSplitRepo, PriceSplitRow } from '../repo-types'
import { withRunLock } from '../run-lock'
import { endsCycleAfter, guardCycleEnd, horizonOf } from './cycle-end'
import { parseNote, releaseSplitHold, wouldBeCorrection } from './corrections'
import { beginWrite, checkBooked, checkWrite, endWrite, IbNotFoundError, isIsoDate, landing } from './entry'
import { loadIbParts, type IbLoadRepos, type IbParts } from './load'
import type { NyNow } from './order-day'
import type { IbClosing, IbCorrectionRepo, IbRunRepo, IbRunRow, NewIbCorrection } from './repo-types'
import { isSplitAnswerOn, splitStates } from './splits'
import type { IbWriteAccept } from './write-errors'

export interface IbSplitDeps { repos: IbLoadRepos & { priceSplitRepo: PriceSplitRepo; ibRunRepo: IbRunRepo; ibCorrectionRepo: IbCorrectionRepo }; now: NyNow }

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

/** The other IB runs on the run's ticker, whatever their status. */
async function siblingsOf(run: IbRunRow, repos: IbSplitDeps['repos']): Promise<IbRunRow[]> {
  const ticker = normTicker(run.ticker)
  return (await repos.ibRunRepo.list()).filter((r) => r.id !== run.id && normTicker(r.ticker) === ticker)
}

/** The parts of the siblings whose books are still read every morning: the active and the paused ones, as of the order day `target`. Read without their lock. */
const liveParts = (siblings: readonly IbRunRow[], repos: IbSplitDeps['repos'], target: ISODate): Promise<IbParts[]> =>
  Promise.all(siblings.filter((r) => r.status === 'active' || r.status === 'paused').map((r) => loadIbParts(r, repos, target)))

/**
 * Each run's latest cycle, the only one that assumes a split, read with the ticker's recorded splits as `change` leaves them and the run's own
 * corrections: its books must hold and it must not end before a later fill. A refusal is thrown as `code`.
 * The booked entries only: a split change is not held against the assumed days of another run.
 */
function checkSplitChange(runs: readonly IbParts[], change: (splits: PriceSplitRow[]) => PriceSplitRow[], target: ISODate, code: string): void {
  for (const parts of runs) {
    const cycle = parts.cycles.at(-1)
    if (cycle === undefined) continue
    try {
      checkBooked({ ...parts, priceSplits: change(parts.priceSplits) }, cycle, target)
    } catch (e) {
      throw e instanceof DomainError ? new DomainError(code) : e
    }
  }
}

/** Runs a check; `ib-settle-first` is answered, not thrown, for the caller to throw after its other checks. Any other error is thrown. */
function refusedUntilSettled(check: () => void): DomainError | null {
  try {
    check()
    return null
  } catch (e) {
    if (e instanceof DomainError && e.kind === 'ib-settle-first') return e
    throw e
  }
}

/**
 * Records the owner's split for the run's ticker and answers it for this run with a split correction: that correction's id, `applied` true.
 * A split, manual or no-split correction the run already has on that day stays its answer: no correction is added, that one's id comes back
 * and `applied` is false, because the ratio typed here does not reach the run's books until that answer is taken back.
 */
export function enterIbSplit(run: IbRunRow, body: unknown, deps: IbSplitDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<{ id: number; applied: boolean }> {
  return withRunLock(run.id, async () => {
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
    // A refusal the owner settles away (`ib-settle-first`) waits until the other runs have been checked: theirs is the one that stays.
    const settleFirst = refusedUntilSettled(() => checkWrite(parts, then, latest, effectiveOn, target))
    // Every other live run on the ticker will assume the split, or read it through the answer it already has for that day.
    checkSplitChange(await liveParts(await siblingsOf(current, deps.repos), deps.repos, target), withSplit, target, 'ib-split-breaks-run')
    if (settleFirst !== null) throw settleFirst
    // The end is judged before anything is recorded; only a split this run takes as its answer can end its cycle.
    const closing = answeredBy === null ? guardCycleEnd(run, then, latest, horizonOf(target, [effectiveOn]), null, accept) : undefined
    // False when another writer recorded a split for that day after the parts were read.
    if (!(await deps.repos.priceSplitRepo.recordOwner(split)).recorded) throw new DomainError('ib-split-recorded')
    const id = answeredBy ?? (await insertAnswer(entry, split, deps.repos, closing))
    await releaseSplitHold(current, deps, effectiveOn)
    await endWrite(current, deps, target)
    return { id, applied: answeredBy === null }
  })
}

/**
 * A removal must not end the cycle of another live run on the ticker: the owner cannot accept that for a run that is not the one removing.
 * Refused as `ib-split-in-use` when a run's latest cycle ends with the split gone and did not end before.
 */
function checkSiblingsEnd(runs: readonly IbParts[], without: (splits: PriceSplitRow[]) => PriceSplitRow[], target: ISODate, day: ISODate): void {
  const horizon = horizonOf(target, [day])
  for (const parts of runs) {
    const cycle = parts.cycles.at(-1)
    if (cycle === undefined) continue
    if (endsCycleAfter({ ...parts, priceSplits: without(parts.priceSplits) }, cycle, horizon, null) !== null && endsCycleAfter(parts, cycle, horizon, null) === null) {
      throw new DomainError('ib-split-in-use')
    }
  }
}

/**
 * Removes an owner's split that no IB run has answered. The other runs on the ticker are read without their lock. A removal that ends this
 * run's cycle (the split's end was the only thing it waited on) asks first, as every write that ends a cycle does: 409 `ib-cycle-ends` unless
 * `acceptCycleEnd` is true, and the split's removal and the closing are stored in one transaction. One that would end another run's cycle is refused.
 */
export function removeIbOwnerSplit(run: IbRunRow, effectiveOn: string, deps: IbSplitDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<void> {
  const { repos } = deps
  return withRunLock(run.id, async () => {
    const { run: current, parts, target, ended } = await beginWrite(run, deps)
    const split = parts.priceSplits.find((s) => s.effectiveOn === effectiveOn)
    if (split === undefined) throw new IbNotFoundError()
    // The lock (decision 14): a split dated before the run's first cycle is `ib-before-start`, one in an ended cycle or before the latest
    // cycle's start `ib-cycle-closed`. It comes before the write's own rules.
    const latest = landing(parts, split.effectiveOn, null, ended)
    if (split.source !== 'owner') throw new DomainError('ib-split-not-removable')
    const others = await siblingsOf(current, repos)
    for (const corrections of [parts.corrections, ...(await Promise.all(others.map((r) => repos.ibCorrectionRepo.listForRun(r.id))))]) {
      if (corrections.some((c) => isSplitAnswerOn(c, effectiveOn))) throw new DomainError('ib-split-answered')
    }
    const without = (splits: PriceSplitRow[]): PriceSplitRow[] => splits.filter((s) => s.effectiveOn !== split.effectiveOn)
    // The removing run is checked as a write of the split's day, like the entering one: `ib-settle-first` where only its assumed days
    // are in the way, and any other refusal of its books as the removal's own code. The other runs are checked on their booked entries.
    const then: IbParts = { ...parts, priceSplits: without(parts.priceSplits) }
    let settleFirst: DomainError | null = null
    try {
      settleFirst = refusedUntilSettled(() => checkWrite(parts, then, latest, split.effectiveOn, target))
    } catch (e) {
      throw e instanceof DomainError ? new DomainError('ib-split-in-use') : e
    }
    const live = await liveParts(others, repos, target)
    checkSplitChange(live, without, target, 'ib-split-in-use')
    checkSiblingsEnd(live, without, target, split.effectiveOn)
    if (settleFirst !== null) throw settleFirst
    // With no unanswered split left, the books may now find the cycle ended: the owner accepts that, or nothing is removed.
    const closing = guardCycleEnd(run, then, latest, horizonOf(target, [split.effectiveOn]), null, accept)
    const removed = await repos.priceSplitRepo.removeOwner(current.ticker, split.effectiveOn, closing === undefined ? undefined : { runId: run.id, closing })
    if (!removed) throw new DomainError('ib-split-not-removable')
    await endWrite(current, deps, target)
  })
}
