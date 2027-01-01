import { DomainError, isIsoDate, type ISODate } from '@st/core'
import type { PriceSplitRepo } from '../repo-types'
import { withRunLock } from '../run-lock'
import type { SplitClosedBy, SplitEventRepo, SplitEventRow } from '../run-split-types'
import { near } from '../split-calendar'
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
import { orderDay, type NyNow } from './order-day'
import type { IbClosing, IbCorrectionRow, IbCycleRow, IbRunRow, NewIbCorrection } from './repo-types'
import type { IbReadDeps } from './runs'
import { IbClosedAfterError, type IbWriteAccept } from './write-errors'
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

/** What closing a split event by an answer writes. */
export type IbAnswerRepos = { splitEventRepo: Pick<SplitEventRepo, 'listForRun' | 'close' | 'put'>; priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker'> }
export interface IbAnswerDeps extends IbReadDeps { repos: IbReadDeps['repos'] & { splitEventRepo: SplitEventRepo } }

async function closeEvents(repos: IbAnswerRepos, run: IbRunRow, day: ISODate, now: NyNow, closedBy: SplitClosedBy): Promise<boolean> {
  const [events, splits] = await Promise.all([repos.splitEventRepo.listForRun(run.id), repos.priceSplitRepo.listForTicker(run.ticker)])
  const record = splits.find((s) => s.effectiveOn === day)
  const figures = record === undefined ? {} : { found: 'recorded' as const, numerator: record.numerator, denominator: record.denominator }
  const open = events.filter((e) => e.closedAt === null)
  const answered = open.filter((e) => e.effectiveOn < day || near(e.effectiveOn, day))
  const wakes = run.status === 'paused' && run.pauseCause === 'split' && answered.length > 0 && answered.length === open.length
  // The last event he answers wakes the run in the write that closes it, so that a run is never paused by a split with none open.
  const woken = wakes ? { activate: true, ibHoldEndsOn: orderDay(now) } : {}
  for (const e of events) {
    // A closed row of the day takes who closed it now; so does a removed split that he entered again, which is a recorded one.
    const rewrite = e.closedAt !== null && (e.effectiveOn === day || (record !== undefined && e.found === 'removed' && near(e.effectiveOn, day)))
    if (!rewrite && !answered.includes(e)) continue
    await repos.splitEventRepo.close(run.id, e.effectiveOn, {
      closedBy, at: now.at, ...(near(e.effectiveOn, day) ? figures : {}), ...(e === answered.at(-1) ? woken : {}),
    })
  }
  if (record !== undefined && !events.some((e) => e.effectiveOn === day)) {
    await repos.splitEventRepo.put({
      runId: run.id, effectiveOn: day, found: 'recorded', numerator: record.numerator, denominator: record.denominator, seen: null,
      was: run.status === 'paused' ? 'paused' : 'active', openedAt: now.at, toldAt: null, askedAt: null, voidedIds: [], ordersWait: false,
      hadFills: false, closedAt: now.at, closedBy,
    })
  }
  return wakes
}

/**
 * The owner's answer dated `day` (a correction, or a split he entered) closes the run's open split events of `day`, of near it and of before it
 * as `answered`. With none left open, a run the split paused is active again and its holds end on the order day: true. A run with no row of a
 * recorded split of `day` gets a closed one, so that a later removal of the split is found. Call inside the run lock, with the run as read in it.
 */
export function closeAnsweredEvent(repos: IbAnswerRepos, run: IbRunRow, day: ISODate, now: NyNow): Promise<boolean> {
  return closeEvents(repos, run, day, now, 'answered')
}

/**
 * Whether an answer of `kind` dated `day` answers the open split: a "no split" names a day near it, and for a recorded split exactly its day (the
 * run counts a record that is not denied on its own day); books typed by hand are from its day or later; a split answer names a record near it.
 */
function coversEvent(kind: IbCorrectionRow['kind'], day: ISODate, e: Pick<SplitEventRow, 'effectiveOn' | 'found'>): boolean {
  if (kind === 'none') return e.found === 'recorded' ? day === e.effectiveOn : near(day, e.effectiveOn)
  return day >= e.effectiveOn || (kind === 'split' && near(day, e.effectiveOn))
}

/**
 * Stores a split, manual, no-split or cash correction. Before anything is written, a "no split" with no open split event is refused
 * (`ib-no-split-hold`), a "no split" naming a day that no open event covers (`coversEvent`) is refused (`ib-none-not-hold`), and a manual answer
 * that no recorded split, no covered event and no expected split of the day answers is refused (`ib-manual-not-split`). A "no split" with no
 * date takes the oldest open event's day. An answer closes the events it answers (`closeAnsweredEvent`), which may wake the run. A "no split"
 * on the day of an older cycle's recorded split stores no row, only closes the event as resumed, and answers null.
 */
export function addIbCorrection(run: IbRunRow, body: unknown, deps: IbAnswerDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<number | null> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target, waiting, ended } = await beginWrite(run, deps)
    const parsed = parseIbCorrection(body, deps.now.today)
    if (parsed.kind === 'cash') refuseClosed(current)
    const events = (await deps.repos.splitEventRepo.listForRun(run.id)).filter((e) => e.closedAt === null)
    const held = events.length > 0
    if (parsed.kind !== 'cash' && parsed.effectiveOn === null && !held) throw new DomainError('ib-no-split-hold')
    const effectiveOn = parsed.kind === 'cash' ? cashDate(parts, waiting) : (parsed.effectiveOn ?? events[0]!.effectiveOn)
    // A closed run takes no answer dated after its close date, whatever the kind (a "no split" marker included).
    refuseAfterClose(current, effectiveOn)
    // The recorded split a split, manual or no-split correction of this date answers; a cash correction answers none.
    const split = splitStates(parts, parts.corrections).find((s) => isSplitAnswerOn({ kind: parsed.kind, effectiveOn }, s.effectiveOn))
    // The lock comes before the split rules. A "no split" answer that names no recorded split is a marker for the split check, not a books event.
    const cycle = parsed.kind === 'none' && split === undefined ? parts.cycles.at(-1)! : landing(parts, effectiveOn, null, ended)
    refuseEndMorning(parts, parsed.kind, effectiveOn)
    if (parsed.kind === 'split' && split === undefined) throw new DomainError('ib-no-recorded-split')
    if (split !== undefined && split.answer !== null) throw new DomainError('ib-split-answered')
    const uncovered = held && !events.some((e) => coversEvent(parsed.kind, effectiveOn, e))
    // Decision 9: a "no split" on the day of a recorded split of an older cycle (`splitStates` does not list it) would be a marker that denies that
    // split for good and cannot be taken back; the recorded split already stops the split check for that pair of days, so no row is stored. The
    // answer only closes the event it covers; one that covers none is refused. No lock applies: no row is written, so no cycle is touched.
    if (parsed.kind === 'none' && split === undefined && parts.priceSplits.some((s) => s.effectiveOn === effectiveOn)) {
      if (!held || uncovered) throw new DomainError('ib-none-not-hold')
      // `resumed`, as no correction is stored that would keep an `answered` one closed.
      await closeEvents(deps.repos, current, effectiveOn, deps.now, 'resumed')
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
    if (entry.kind !== 'cash') await closeAnsweredEvent(deps.repos, current, effectiveOn, deps.now)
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
