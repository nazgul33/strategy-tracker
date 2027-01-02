import type { ISODate } from '@st/core'
import type { PriceSplitPendingRepo } from '../repo-types'
import { splitReaches } from '../run-split-hold'
import { near } from '../split-calendar'
import { jumpOn, misfitOf, type JumpSeen } from '../split-jump'
import { bookFault } from './assumed-fit'
import { mayFixAgain, type IbAgainRepos } from './day-plan'
import { expectedSplitFor } from './expected-split'
import { bookedSliceOf, type IbLoadRepos, type IbParts } from './load'
import type { IbCycleRow, IbRefPriceRow } from './repo-types'
import { pairsOf, touchedBy } from './split-merge'
import { splitAnswerOn, splitStates } from './splits'

/** Why the plan of a day sends no orders although nothing is paused: a split the run has to be told about first (decisions 4, 5 and 10), or a price of the day that does not fit one. */
export type IbSplitBlock =
  | { kind: 'merge'; ownerOn: ISODate; providerOn: ISODate; ratioNum: number; ratioDen: number }
  | { kind: 'books'; effectiveOn: ISODate; ratioNum: number; ratioDen: number; fault: string }
  /** `effectiveOn`, the jump's day, is what an answer is dated; a block read back from a log row may carry none. */
  | { kind: 'jump'; effectiveOn?: ISODate; ratioNum: number; ratioDen: number; lastClose: bigint; price: bigint }
  | ({ kind: 'price-old-terms' } & IbOldPrice<bigint>)

/** `effectiveOn` is the day of the split the run counts and of the price, `lastClose` the close before it in the split's terms. The price is from before that split, or a jump from that close. */
interface IbOldPrice<P> { effectiveOn: ISODate; ratioNum: number; ratioDen: number; lastClose: P; price: P }

/** The wire form of a block: its prices are decimal strings. */
export type IbSplitBlockDto = Exclude<IbSplitBlock, { kind: 'jump' | 'price-old-terms' }>
  | { kind: 'jump'; effectiveOn?: ISODate; ratioNum: number; ratioDen: number; lastClose: string; price: string }
  | ({ kind: 'price-old-terms' } & IbOldPrice<string>)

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
 * The jump that blocks the plan of `today` (`jumpOn` of the stored closes and the day's stored price), of a run created before the jump's day,
 * with or without shares. A split or manual correction dated that day or later closes it, and so does a "no split" near that day.
 */
export function openJumpOf(parts: IbParts, storedRef: IbRefPriceRow | null, today: ISODate): { effectiveOn: ISODate; seen: JumpSeen } | null {
  const closes = parts.closes.map((c) => ({ tradeDate: c.date, close: c.close }))
  const found = jumpOn({ today, closes, price: storedRef, splits: parts.priceSplits })
  if (found === null) return null
  const day = found.effectiveOn
  if (!splitReaches(day, day, parts.run.createdAt)) return null
  const closed = parts.corrections.some((c) => (c.kind === 'none' ? near(c.effectiveOn, day) : c.kind !== 'cash' && c.effectiveOn >= day))
  return closed ? null : found
}

/**
 * The stored price of `date` does not fit a split of that day that the run counts (`misfitOf`): the books are on the new share count and the
 * price may not be. The jump note never stands in for this: its "no split" would deny the split. A run that answered "no split" to it does not
 * count it, and the price is then the true one for it.
 */
function misfitPriceOf(parts: IbParts, storedRef: IbRefPriceRow | null, date: ISODate): IbSplitBlock | null {
  if (storedRef === null || splitAnswerOn(parts.corrections, date)?.kind === 'none') return null
  const closes = parts.closes.map((c) => ({ tradeDate: c.date, close: c.close }))
  const found = misfitOf({ day: date, price: storedRef.price, closes, splits: parts.priceSplits })
  if (found === null) return null
  const { split: { numerator: ratioNum, denominator: ratioDen }, lastClose } = found
  return { kind: 'price-old-terms', effectiveOn: date, ratioNum, ratioDen, lastClose, price: storedRef.price }
}

/**
 * The split block of the plan of `date`, the first that holds: `merge` (a pair of an owner's and a provider's split that touches the run),
 * `books` (the latest cycle, see `splitBooksFault`), `price-old-terms` (`storedRef`, the price of `date`, see `misfitPriceOf`), `jump`
 * (`openJumpOf`, only for the plan of `today`). Pure.
 */
export function splitBlockFor(parts: IbParts, storedRef: IbRefPriceRow | null, date: ISODate, today: ISODate): IbSplitBlock | null {
  const pair = pairsOf(parts.priceSplits).find((p) => touchedBy(parts, p))
  if (pair !== undefined) return { kind: 'merge', ...pair }
  const latest = parts.cycles.at(-1)
  const books = latest === undefined ? null : splitBooksFault(parts, latest)
  if (books !== null) return { kind: 'books', ...books }
  const misfit = misfitPriceOf(parts, storedRef, date)
  if (misfit !== null) return misfit
  const jump = date === today ? openJumpOf(parts, storedRef, today) : null
  if (jump === null) return null
  const { ratioNum, ratioDen, before, after } = jump.seen
  return { kind: 'jump', effectiveOn: jump.effectiveOn, ratioNum, ratioDen, lastClose: before, price: after }
}

/** The blocks a price of today makes, which a list of runs names on the run's row. */
export type IbRowBlock = 'split-jump' | 'price-old-terms'

/**
 * The block of today's plan that the row of an active run shows; null for every other run and block, and once the order day the run page plans
 * (`target`) is past today. `storedRef`: the price of `today`.
 */
function rowBlockOf(parts: IbParts, storedRef: IbRefPriceRow | null, target: ISODate, today: ISODate): IbRowBlock | null {
  if (parts.run.status !== 'active' || target !== today) return null
  const block = splitBlockFor(parts, storedRef, today, today)
  return block?.kind === 'jump' ? 'split-jump' : block?.kind === 'price-old-terms' ? 'price-old-terms' : null
}

export type IbRowBlockRepos = IbAgainRepos & Pick<IbLoadRepos, 'splitCalendarRepo'> & { priceSplitPendingRepo: Pick<PriceSplitPendingRepo, 'list'> }

/**
 * `rowBlockOf`, and null where the run page's plan gives another reason first (`planFor`): a day cancelled for good, a split reported and not
 * recorded, a split the calendar lists. Inside the run lock.
 */
export async function rowBlockLocked(repos: IbRowBlockRepos, parts: IbParts, storedRef: IbRefPriceRow | null, target: ISODate, today: ISODate): Promise<IbRowBlock | null> {
  const block = rowBlockOf(parts, storedRef, target, today)
  if (block === null) return null
  const { id, ticker } = parts.run
  const [mark, pending, expected] = await Promise.all([
    repos.ibDayCancelRepo.get(id, today), repos.priceSplitPendingRepo.list(ticker), expectedSplitFor(parts, repos, today),
  ])
  // A block is of an order day that is today, so its close is ahead: any time before it answers `mayFixAgain` the same.
  const cancelled = mark !== null && (await mayFixAgain(repos, id, today, '00:00')) !== 'yes'
  return cancelled || pending.length > 0 || expected !== null ? null : block
}
