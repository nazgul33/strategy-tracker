import { DomainError, type ISODate } from '@st/core'
import { prevTradingDay } from '@st/calendar'
import { withRunLock } from '../run-lock'
import { isInt32 } from '../vr/runs'
import { reopenEarlier } from './booking'
import { cycleEndedBySplit } from './cycles'
import { beginWrite, checkBooks, checkCycleEnd, endWrite, IbNotFoundError, isIsoDate, landing, MAX_NOTE, NEW_ENTRY_ID, usd } from './entry'
import { bookedSliceOf, type IbParts } from './load'
import { orderDay } from './order-day'
import type { IbCorrectionRow, IbCycleRow, IbRunRow, NewIbCorrection } from './repo-types'
import type { IbReadDeps } from './runs'
import { isSplitAnswerOn, splitAnsweredBy, splitStates, type IbSplitState } from './splits'

const KINDS: readonly IbCorrectionRow['kind'][] = ['split', 'manual', 'cash', 'none']

type ParsedCorrection = Omit<NewIbCorrection, 'runId' | 'effectiveOn'> & { effectiveOn: ISODate | null }

/** A split's ratio is not read here: it comes from the recorded split (`recordedRatio`). */
function parseIbCorrection(body: any, today: ISODate): ParsedCorrection {
  const kind = body?.kind
  if (!KINDS.includes(kind)) throw new DomainError('invalid-kind')
  const dateless = kind === 'none' && (body.effectiveOn === undefined || body.effectiveOn === null)
  if (!dateless) {
    if (!isIsoDate(body.effectiveOn)) throw new DomainError('invalid-date')
    if (body.effectiveOn > today) throw new DomainError('correction-date-in-future')
  }
  const out: ParsedCorrection = {
    kind, effectiveOn: dateless ? null : body.effectiveOn, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null,
  }
  if (kind === 'manual') {
    if (!isInt32(body.shares) || body.shares < 1) throw new DomainError('invalid-shares')
    const avg = usd(body.avgPrice, 'invalid-price')
    if (avg <= 0n) throw new DomainError('invalid-price')
    out.shares = body.shares
    out.avgPrice = avg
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

/** The day that tripped the check: the previous trading day of the open split hold. */
function falseAlarmDate(parts: IbParts, today: ISODate): ISODate {
  const hold = parts.holds.filter((h) => h.toDate === null && h.reason === 'split-suspected').at(-1)
  return prevTradingDay(hold ? hold.fromDate : today)
}

/** The books of `cycle` with the run's correction rows as they would be after the write: no negative shares or cash, no fill after the cycle's end. */
export function checkWouldBe(parts: IbParts, cycle: IbCycleRow, wouldBe: readonly IbCorrectionRow[], target: ISODate): void {
  const slice = bookedSliceOf(parts, cycle, wouldBe)
  checkBooks(slice, slice.fills, slice.corrections)
  checkCycleEnd(slice, slice.fills, slice.corrections, target)
}

/** A split, manual or no-split correction answers a split hold: the hold ends on the order day and the run is active again. */
export async function releaseSplitHold(run: IbRunRow, deps: IbReadDeps): Promise<void> {
  if (run.holdReason === null) return
  await deps.repos.ibHoldRepo.closeOpen(run.id, orderDay(deps.now))
  await deps.repos.ibRunRepo.updateStatus(run.id, 'active', null)
}

export function addIbCorrection(run: IbRunRow, body: unknown, deps: IbReadDeps): Promise<number> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    const parsed = parseIbCorrection(body, deps.now.today)
    const held = current.holdReason !== null
    if (parsed.effectiveOn === null && !held) throw new DomainError('ib-no-split-hold')
    const effectiveOn = parsed.effectiveOn ?? falseAlarmDate(parts, deps.now.today)
    // The recorded split a split, manual or no-split correction of this date answers; a cash correction answers none.
    const split = splitStates(parts, parts.corrections).find((s) => isSplitAnswerOn({ kind: parsed.kind, effectiveOn }, s.effectiveOn))
    if (parsed.kind === 'split' && split === undefined) throw new DomainError('ib-no-recorded-split')
    if (split !== undefined && split.answer !== null) throw new DomainError('ib-split-answered')
    if (parsed.kind === 'none' && split === undefined && !held) throw new DomainError('ib-no-split-hold')
    const ratio = parsed.kind === 'split' && split !== undefined ? recordedRatio(body, split) : {}
    const entry: NewIbCorrection = { ...parsed, ...ratio, runId: run.id, effectiveOn }
    // A "no split" answer that names no recorded split is a marker for the split check, not a books event: its date never refuses it.
    if (entry.kind !== 'none' || split !== undefined) {
      const { cycle, reopen, after } = landing(parts, effectiveOn, null)
      checkWouldBe(after, cycle, [...parts.corrections, { ...entry, id: NEW_ENTRY_ID, createdAt: '' }], target)
      if (reopen && !(await reopenEarlier(parts, deps.repos))) throw new DomainError('ib-cycle-closed')
    }
    const id = await deps.repos.ibCorrectionRepo.insert(entry)
    if (entry.kind !== 'cash') await releaseSplitHold(current, deps)
    await endWrite(current, deps, target)
    return id
  })
}

/**
 * Takes back the current answer to a recorded split of the latest cycle; the split is assumed again.
 * When the cycle before the latest ended on that answer, the latest cycle is removed with it: the earlier one is the latest again and waits
 * on the assumed split. That is refused (`ib-cycle-closed`) once the latest cycle holds anything else.
 */
export function removeIbSplitAnswer(run: IbRunRow, correctionId: number, deps: IbReadDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    if (!parts.corrections.some((c) => c.id === correctionId)) throw new IbNotFoundError()
    const answered = splitAnsweredBy(splitStates(parts, parts.corrections), correctionId)
    if (answered === undefined) throw new DomainError('ib-correction-not-removable')
    const without: IbParts = { ...parts, corrections: parts.corrections.filter((c) => c.id !== correctionId) }
    const { cycle, reopen, after } = landing(without, null, cycleEndedBySplit(parts, answered.effectiveOn) ?? parts.cycles.at(-1)!)
    checkWouldBe(after, cycle, after.corrections, target)
    // The cycle row goes first: were the answer's removal to fail, the next read would open the same cycle again.
    if (reopen && !(await reopenEarlier(without, deps.repos))) throw new DomainError('ib-cycle-closed')
    await deps.repos.ibCorrectionRepo.deleteById(run.id, correctionId)
    await endWrite(current, deps, target)
  })
}
