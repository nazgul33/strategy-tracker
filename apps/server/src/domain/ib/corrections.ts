import { DomainError, isIsoDate, type ISODate } from '@st/core'
import { prevTradingDay } from '@st/calendar'
import { withRunLock } from '../run-lock'
import { usd } from '../fill-fields'
import { isInt32 } from '../int32'
import { assumption } from './assumed'
import { cashLanding } from './cash-rule'
import { refuseAfterClose, refuseClosed } from './closed'
import { guardCycleEnd, horizonOf } from './cycle-end'
import { cycleEndedBySplit, refuseEndMorning } from './cycles'
import { expectedSplitFor } from './expected-split'
import { beginWrite, checkWrite, endWrite, IbNotFoundError, landing, MAX_NOTE, NEW_ENTRY_ID } from './entry'
import type { IbParts } from './load'
import { orderDay } from './order-day'
import type { IbClosing, IbCorrectionRow, IbCycleRow, IbRunRow, NewIbCorrection } from './repo-types'
import type { IbReadDeps } from './runs'
import { IbClosedAfterError, type IbWriteAccept } from './write-errors'
import { coversHold, holdSplitOn, openSplitHold } from './split-hold-rule'
import { isSplitAnswerOn, splitAnsweredBy, splitStates, type IbSplitState } from './splits'

const KINDS: readonly IbCorrectionRow['kind'][] = ['split', 'manual', 'cash', 'none']

type ParsedCorrection = Omit<NewIbCorrection, 'runId' | 'effectiveOn'> & { effectiveOn: ISODate | null }

/**
 * A split's ratio is not read here: it comes from the recorded split (`recordedRatio`). A cash body's `effectiveOn` is not read either: the
 * server dates a cash correction (`cashLanding`), so its parsed date is null.
 */
function parseIbCorrection(body: any, today: ISODate): ParsedCorrection {
  const kind = body?.kind
  if (!KINDS.includes(kind)) throw new DomainError('invalid-kind')
  const dateless = kind === 'cash' || (kind === 'none' && (body.effectiveOn === undefined || body.effectiveOn === null))
  if (!dateless) {
    if (!isIsoDate(body.effectiveOn)) throw new DomainError('invalid-date')
    if (body.effectiveOn > today) throw new DomainError('correction-date-in-future')
  }
  const out: ParsedCorrection = {
    kind, effectiveOn: dateless ? null : body.effectiveOn, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null,
  }
  if (kind === 'manual') {
    // The cash the broker paid for a fraction of a share (decision 1): absent or null is none; with it the answer may leave no share.
    const cash = body.amountCents
    if (cash !== undefined && cash !== null) {
      if (!isInt32(cash) || cash <= 0) throw new DomainError('invalid-amount')
      out.amountCents = cash
    }
    if (!isInt32(body.shares) || body.shares < (out.amountCents === null ? 1 : 0)) throw new DomainError('invalid-shares')
    out.shares = body.shares
    // A manual to no shares has no price to read.
    out.avgPrice = 0n
    if (body.shares > 0) {
      const avg = usd(body.avgPrice, 'invalid-price')
      if (avg <= 0n) throw new DomainError('invalid-price')
      out.avgPrice = avg
    }
  } else if (kind === 'cash') {
    if (!isInt32(body.amountCents) || body.amountCents === 0) throw new DomainError('invalid-amount')
    out.amountCents = body.amountCents
  }
  out.note = parseNote(body.note)
  return out
}

/** An empty note or none is stored as null. */
export function parseNote(note: unknown): string | null {
  if (note === undefined || note === null) return null
  if (typeof note !== 'string' || note.length > MAX_NOTE) throw new DomainError('invalid-note')
  return note === '' ? null : note
}

/** The ratio a split answer is booked with: the recorded one. A ratio part the body gives must repeat it. */
function recordedRatio(body: any, split: IbSplitState): Pick<NewIbCorrection, 'ratioNum' | 'ratioDen'> {
  const repeats = (given: unknown, recorded: number) => given === undefined || given === null || given === recorded
  if (!repeats(body.ratioNum, split.ratioNum) || !repeats(body.ratioDen, split.ratioDen)) throw new DomainError('ib-split-mismatch')
  return { ratioNum: split.ratioNum, ratioDen: split.ratioDen }
}

/** The day that tripped the check: the day a split would take effect for the open split hold (`holdSplitOn`). */
function falseAlarmDate(parts: IbParts, today: ISODate): ISODate {
  const hold = openSplitHold(parts.holds)
  return hold ? holdSplitOn(hold) : prevTradingDay(today)
}

/** The date a new cash correction is stored with: the latest cycle's start, while it has no buy and is not waiting to be settled. */
function cashDate(parts: IbParts, waiting: boolean): ISODate {
  const latest = parts.cycles.at(-1)!
  const date = cashLanding(parts, latest, assumption(parts, latest), waiting)
  if (date === null) throw new DomainError('ib-cash-after-buy')
  return date
}

/** A manual correction dated on or after the day of a calendar entry no answer covers yet answers that expected split. */
async function answersExpectedSplit(parts: IbParts, deps: IbReadDeps, target: ISODate, day: ISODate): Promise<boolean> {
  const entry = await expectedSplitFor(parts, deps.repos, target)
  return entry !== null && day >= entry.effectiveOn
}

/** A correction that is not stored yet, as its row will be: after every stored correction of its day. */
export const wouldBeCorrection = (entry: NewIbCorrection): IbCorrectionRow => ({ ...entry, id: NEW_ENTRY_ID, createdAt: '' })

/**
 * An answer dated `effectiveOn` releases an open split hold only when it covers it (`coversHold`): the hold ends on the order day and the run is
 * active again. A hold row that cannot be found is released by any answer, as the status says the run is held. True when released.
 */
export async function releaseSplitHold(run: IbRunRow, deps: IbReadDeps, effectiveOn: ISODate): Promise<boolean> {
  if (run.holdReason === null) return false
  const hold = openSplitHold(await deps.repos.ibHoldRepo.listForRun(run.id))
  if (hold !== null && !coversHold(hold, effectiveOn)) return false
  await deps.repos.ibHoldRepo.closeOpen(run.id, orderDay(deps.now))
  await deps.repos.ibRunRepo.updateStatus(run.id, 'active', null)
  return true
}

/**
 * Stores a split, manual, no-split or cash correction. Before anything is written, a "no split" with no hold is refused (`ib-no-split-hold`),
 * a "no split" naming a day with a recorded split is refused unless the hold covers that day (`ib-none-not-hold`), and a manual answer that no
 * recorded split, no covering hold and no expected split of the day answers is refused (`ib-manual-not-split`). A "no split" on the day of an
 * older cycle's recorded split stores no row, only releases the hold it covers, and answers null.
 */
export function addIbCorrection(run: IbRunRow, body: unknown, deps: IbReadDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<number | null> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target, waiting, ended } = await beginWrite(run, deps)
    const parsed = parseIbCorrection(body, deps.now.today)
    if (parsed.kind === 'cash') refuseClosed(current)
    const held = current.holdReason !== null
    if (parsed.kind !== 'cash' && parsed.effectiveOn === null && !held) throw new DomainError('ib-no-split-hold')
    const effectiveOn = parsed.kind === 'cash' ? cashDate(parts, waiting) : (parsed.effectiveOn ?? falseAlarmDate(parts, deps.now.today))
    // A closed run takes no answer dated after its close date, whatever the kind (a "no split" marker included).
    refuseAfterClose(current, effectiveOn)
    // The recorded split a split, manual or no-split correction of this date answers; a cash correction answers none.
    const split = splitStates(parts, parts.corrections).find((s) => isSplitAnswerOn({ kind: parsed.kind, effectiveOn }, s.effectiveOn))
    // The lock comes before the split rules. A "no split" answer that names no recorded split is a marker for the split check, not a books event.
    const cycle = parsed.kind === 'none' && split === undefined ? parts.cycles.at(-1)! : landing(parts, effectiveOn, null, ended)
    refuseEndMorning(parts, parsed.kind, effectiveOn)
    if (parsed.kind === 'split' && split === undefined) throw new DomainError('ib-no-recorded-split')
    if (split !== undefined && split.answer !== null) throw new DomainError('ib-split-answered')
    // The hold a held run's answer must cover to release it; null for a run that is not held (or whose hold row cannot be found).
    const hold = held ? openSplitHold(parts.holds) : null
    const uncovered = hold !== null && !coversHold(hold, effectiveOn)
    // Decision 9: a "no split" on the day of a recorded split of an older cycle (`splitStates` does not list it) would be a marker that denies that
    // split for good and cannot be taken back; the recorded split already stops the split check for that pair of days, so no row is stored. The
    // answer only releases the hold it covers; one that releases nothing is refused. No lock applies: no row is written, so no cycle is touched.
    if (parsed.kind === 'none' && split === undefined && parts.priceSplits.some((s) => s.effectiveOn === effectiveOn)) {
      if (!held || uncovered) throw new DomainError('ib-none-not-hold')
      await releaseSplitHold(current, deps, effectiveOn)
      await endWrite(current, deps, target)
      return null
    }
    if (parsed.kind === 'none' && split === undefined && !held) throw new DomainError('ib-no-split-hold')
    if (parsed.kind === 'manual' && split === undefined && (!held || uncovered) && !(await answersExpectedSplit(parts, deps, target, effectiveOn))) {
      throw new DomainError('ib-manual-not-split')
    }
    if (parsed.kind === 'none' && split === undefined && parsed.effectiveOn !== null && uncovered) throw new DomainError('ib-none-not-hold')
    const ratio = parsed.kind === 'split' && split !== undefined ? recordedRatio(body, split) : {}
    const entry: NewIbCorrection = { ...parsed, ...ratio, runId: run.id, effectiveOn }
    // A "no split" answer that names no recorded split is a marker, not a books event: its date never refuses it.
    let closing: IbClosing | undefined
    if (entry.kind !== 'none' || split !== undefined) {
      const then = { ...parts, corrections: [...parts.corrections, wouldBeCorrection(entry)] }
      checkWrite(parts, then, cycle, effectiveOn, target)
      closing = guardCycleEnd(run, then, cycle, horizonOf(target, [effectiveOn]), null, accept)
    }
    const id = await deps.repos.ibCorrectionRepo.insert(entry, closing)
    if (entry.kind !== 'cash') await releaseSplitHold(current, deps, effectiveOn)
    await endWrite(current, deps, target)
    return id
  })
}

/**
 * Takes back the current answer to a recorded split of the latest cycle; the split is assumed again. Refused (`ib-cycle-closed`) when an
 * ended cycle stands on the answer: it ended the cycle before the latest, or it is dated inside a cycle that has ended. An answer dated after a
 * closed run's close date answers `ib-run-closed-after` (`IbClosedAfterError`) instead.
 */
export function removeIbSplitAnswer(run: IbRunRow, correctionId: number, deps: IbReadDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target, ended } = await beginWrite(run, deps)
    const stored = parts.corrections.find((c) => c.id === correctionId)
    if (stored === undefined) throw new IbNotFoundError()
    // `splitStates` lists the latest cycle's splits only: an answer dated in an earlier cycle is locked, not merely not removable.
    if (stored.kind !== 'cash' && stored.effectiveOn < parts.cycles.at(-1)!.startDate) throw new DomainError('ib-cycle-closed')
    const answered = splitAnsweredBy(splitStates(parts, parts.corrections), correctionId)
    if (answered === undefined) throw new DomainError('ib-correction-not-removable')
    if (cycleEndedBySplit(parts, answered.effectiveOn) !== null) throw new DomainError('ib-cycle-closed')
    let cycle: IbCycleRow
    try {
      cycle = landing(parts, answered.effectiveOn, null, ended)
    } catch (e) {
      throw e instanceof DomainError && !(e instanceof IbClosedAfterError) ? new DomainError('ib-cycle-closed') : e
    }
    const without: IbParts = { ...parts, corrections: parts.corrections.filter((c) => c.id !== correctionId) }
    checkWrite(parts, without, cycle, answered.effectiveOn, target)
    await deps.repos.ibCorrectionRepo.deleteById(run.id, correctionId)
    await endWrite(current, deps, target)
  })
}
