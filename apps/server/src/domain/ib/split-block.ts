import type { ISODate } from '@st/core'
import type { IbMorning } from '@st/strategies/infinite-buying'
import { bookFault } from './assumed-fit'
import { bookedSliceOf, type IbParts } from './load'
import type { IbCycleRow, IbRefPriceRow } from './repo-types'
import { splitJumpOf } from './split-check'
import { pairsOf, touchedBy } from './split-merge'
import { splitStates } from './splits'

/** Why the plan of a day sends no orders although nothing is paused: a split the run has to be told about first (decisions 4, 5 and 10). */
export type IbSplitBlock =
  | { kind: 'merge'; ownerOn: ISODate; providerOn: ISODate; ratioNum: number; ratioDen: number }
  | { kind: 'books'; effectiveOn: ISODate; ratioNum: number; ratioDen: number; fault: string }
  | { kind: 'jump'; ratioNum: number; ratioDen: number; lastClose: bigint; price: bigint }

/** The wire form of a block: its prices are decimal strings. */
export type IbSplitBlockDto = Exclude<IbSplitBlock, { kind: 'jump' }> | { kind: 'jump'; ratioNum: number; ratioDen: number; lastClose: string; price: string }

export interface IbSplitBooksFault { effectiveOn: ISODate; ratioNum: number; ratioDen: number; fault: string }

/**
 * The latest cycle's booked entries fail the books check with the assumed split corrections counted while the same entries with only the
 * stored corrections (ids from 0) pass it: the oldest unanswered split of the cycle and the fault. Null for any other cycle (nothing is
 * assumed there) and when the books fail without the assumed splits too (that failure is the entries' own).
 */
export function splitBooksFault(parts: IbParts, cycle: IbCycleRow): IbSplitBooksFault | null {
  const slice = bookedSliceOf(parts, cycle)
  const fault = bookFault(slice.cycle, slice.fills, slice.corrections)
  if (fault === null || bookFault(slice.cycle, slice.fills, slice.corrections.filter((c) => c.id >= 0)) !== null) return null
  const oldest = splitStates(parts, parts.corrections).find((s) => s.answer === null)
  return oldest === undefined ? null : { effectiveOn: oldest.effectiveOn, ratioNum: oldest.ratioNum, ratioDen: oldest.ratioDen, fault }
}

/**
 * The split block of the plan of `date`, the first that holds: `merge` (a pair of an owner's and a provider's split that touches the run),
 * `books` (the latest cycle, see `splitBooksFault`), `jump` (`splitJumpOf`: a pre-market price in a split band on `today`). Pure.
 */
export function splitBlockFor(parts: IbParts, storedRef: IbRefPriceRow | null, morning: IbMorning, date: ISODate, today: ISODate): IbSplitBlock | null {
  const pair = pairsOf(parts.priceSplits).find((p) => touchedBy(parts, p))
  if (pair !== undefined) return { kind: 'merge', ...pair }
  const latest = parts.cycles.at(-1)
  const books = latest === undefined ? null : splitBooksFault(parts, latest)
  if (books !== null) return { kind: 'books', ...books }
  const jump = splitJumpOf(parts, storedRef, morning, date, today)
  return jump === null ? null : { kind: 'jump', ...jump }
}
