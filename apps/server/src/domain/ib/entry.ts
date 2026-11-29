import { DomainError, type ISODate } from '@st/core'
import { parseUsd } from '@st/core/money'
import { ibBookIssue, ibBooks, ibReplay, type IbCorrection, type IbFill } from '@st/strategies/infinite-buying'
import { ensureCycle } from './cycles'
import type { IbReadDeps } from './runs'
import type { IbParts, IbSlice } from './load'
import { orderDay } from './order-day'
import type { IbCycleRow, IbRunRow } from './repo-types'

export class IbNotFoundError extends Error {}

/** Sorts after every stored id on the day it falls on. */
export const NEW_ENTRY_ID = Number.MAX_SAFE_INTEGER
export const MAX_NOTE = 255

export function isIsoDate(v: unknown): v is ISODate {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const t = Date.parse(`${v}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v
}

export function usd(v: unknown, code: string): bigint {
  if (typeof v !== 'string') throw new DomainError(code)
  try {
    return parseUsd(v)
  } catch {
    throw new DomainError(code)
  }
}

/** Reads the run again under the lock and freezes the next cycle when the last one has ended. */
export async function beginWrite(run: IbRunRow, deps: IbReadDeps): Promise<{ run: IbRunRow; parts: IbParts; target: ISODate }> {
  const current = (await deps.repos.ibRunRepo.get(run.id)) ?? run
  const target = orderDay(deps.now)
  const { parts } = await ensureCycle(current, deps.repos, target)
  return { run: current, parts, target }
}

export async function endWrite(run: IbRunRow, deps: IbReadDeps, target: ISODate): Promise<void> {
  await ensureCycle(run, deps.repos, target)
}

/** Plan call 11: the latest cycle can be removed when it holds nothing and an earlier cycle exists. A "no split" answer is a marker, not content. */
export function canReopen(parts: IbParts): boolean {
  const latest = parts.cycles.at(-1)
  return parts.cycles.length > 1 && latest !== undefined && parts.fills.every((f) => f.id <= latest.openFillId) && parts.corrections.every((c) => c.kind === 'none' || c.effectiveOn < latest.startDate)
}

/**
 * The cycle a write lands in. `belongs` is the cycle of a fill that is edited or deleted, null for a new entry; `date` is the date the entry will carry.
 * Only the latest cycle takes writes, unless it can be removed and the entry belongs in the one before it.
 * `after` is what the write's checks read: the parts once the latest cycle is removed, when the write removes it. The cycle before it is then
 * the latest again and assumes its unanswered splits.
 */
export function landing(parts: IbParts, date: ISODate | null, belongs: IbCycleRow | null): { cycle: IbCycleRow; reopen: boolean; after: IbParts } {
  const { cycles } = parts
  if (date !== null && date < cycles[0]!.startDate) throw new DomainError('ib-before-start')
  const latest = cycles.at(-1)!
  const cycle = belongs ?? (date! >= latest.startDate ? latest : (cycles.at(-2) ?? latest))
  const reopen = cycle.id !== latest.id
  if (reopen && !(canReopen(parts) && cycle.id === cycles.at(-2)!.id)) throw new DomainError('ib-cycle-closed')
  if (date !== null && date < cycle.startDate) throw new DomainError('ib-cycle-closed')
  return { cycle, reopen, after: reopen ? { ...parts, cycles: cycles.slice(0, -1) } : parts }
}

/** The would-be entries of the cycle must keep the shares and the cash at or above 0 and the books inside the safe integer range. */
export function checkBooks(slice: IbSlice, fills: readonly IbFill[], corrections: readonly IbCorrection[]): void {
  try {
    const issue = ibBookIssue(slice.cycle, fills, corrections)
    if (issue !== null) throw new DomainError(`ib-${issue}`)
    ibBooks(slice.cycle, fills, corrections)
  } catch (e) {
    if (e instanceof RangeError) throw new DomainError('ib-too-large')
    throw e
  }
}

/**
 * The would-be entries must not end the cycle on a morning M while one of the would-be fills is dated on or after M:
 * the next cycle would start without that fill. Run after `checkBooks`, before any store is changed.
 */
export function checkCycleEnd(slice: IbSlice, fills: readonly IbFill[], corrections: readonly IbCorrection[], target: ISODate): void {
  let endsOn: ISODate | null = null
  try {
    const morning = ibReplay({ cycle: slice.cycle, fills, corrections, holds: slice.holds, closes: slice.closes, priceSplits: slice.priceSplits, target })
    if (morning.kind === 'cycle-ended') endsOn = morning.date
  } catch (e) {
    if (!(e instanceof RangeError)) throw e
  }
  if (endsOn !== null && fills.some((f) => f.filledOn >= endsOn!)) throw new DomainError('ib-fill-after-cycle-end')
}
