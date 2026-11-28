import { DomainError, type ISODate } from '@st/core'
import { prevTradingDay } from '@st/calendar'
import { withRunLock } from '../run-lock'
import { isInt32 } from '../vr/runs'
import { reopenEarlier } from './booking'
import { beginWrite, checkBooks, checkCycleEnd, endWrite, isIsoDate, landing, MAX_NOTE, NEW_ENTRY_ID, usd } from './entry'
import { correctionOf, sliceOf, type IbParts } from './load'
import { orderDay } from './order-day'
import type { IbCorrectionRow, IbRunRow, NewIbCorrection } from './repo-types'
import type { IbReadDeps } from './runs'

const KINDS: readonly IbCorrectionRow['kind'][] = ['split', 'manual', 'cash', 'none']
const MAX_RATIO = 1000

type ParsedCorrection = Omit<NewIbCorrection, 'runId' | 'effectiveOn'> & { effectiveOn: ISODate | null }

const ratioPart = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_RATIO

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
  if (kind === 'split') {
    if (!ratioPart(body.ratioNum) || !ratioPart(body.ratioDen) || body.ratioNum === body.ratioDen) throw new DomainError('invalid-ratio')
    out.ratioNum = body.ratioNum
    out.ratioDen = body.ratioDen
  } else if (kind === 'manual') {
    if (!isInt32(body.shares) || body.shares < 1) throw new DomainError('invalid-shares')
    const avg = usd(body.avgPrice, 'invalid-price')
    if (avg <= 0n) throw new DomainError('invalid-price')
    out.shares = body.shares
    out.avgPrice = avg
  } else if (kind === 'cash') {
    if (!isInt32(body.amountCents) || body.amountCents === 0) throw new DomainError('invalid-amount')
    out.amountCents = body.amountCents
  }
  const note = body.note
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > MAX_NOTE)) throw new DomainError('invalid-note')
  out.note = note === undefined || note === null || note === '' ? null : note
  return out
}

/** The day that tripped the check: the previous trading day of the open split hold. */
function falseAlarmDate(parts: IbParts, today: ISODate): ISODate {
  const hold = parts.holds.filter((h) => h.toDate === null && h.reason === 'split-suspected').at(-1)
  return prevTradingDay(hold ? hold.fromDate : today)
}

export function addIbCorrection(run: IbRunRow, body: unknown, deps: IbReadDeps): Promise<number> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    const parsed = parseIbCorrection(body, deps.now.today)
    if (parsed.kind === 'none' && current.holdReason === null) throw new DomainError('ib-no-split-hold')
    const effectiveOn = parsed.effectiveOn ?? falseAlarmDate(parts, deps.now.today)
    const entry: NewIbCorrection = { ...parsed, runId: run.id, effectiveOn }
    // A "no split" answer is a marker for the split check, not a books event: its date never refuses it.
    if (entry.kind !== 'none') {
      const { cycle, reopen } = landing(parts, effectiveOn, null)
      const slice = sliceOf(parts, cycle)
      const corrections = [...slice.corrections, correctionOf({ ...entry, id: NEW_ENTRY_ID, createdAt: '' })]
      checkBooks(slice, slice.fills, corrections)
      checkCycleEnd(slice, slice.fills, corrections, target)
      if (reopen && !(await reopenEarlier(parts, deps.repos))) throw new DomainError('ib-cycle-closed')
    }
    const id = await deps.repos.ibCorrectionRepo.insert(entry)
    if (entry.kind !== 'cash' && current.holdReason !== null) {
      await deps.repos.ibHoldRepo.closeOpen(run.id, orderDay(deps.now))
      await deps.repos.ibRunRepo.updateStatus(run.id, 'active', null)
    }
    await endWrite(current, deps, target)
    return id
  })
}
