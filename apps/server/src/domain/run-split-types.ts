import type { ISODate, RunState } from '@st/core'
import type { NewLedgerEntry } from './repo-types'

/** How a run's split was answered: the pre-fill taken, the owner's figures, "no split", or no shares held on the day (answered by itself). */
export type SplitAnswerKind = 'confirmed' | 'edited' | 'none' | 'auto'

/** The settings key that holds the New York day of the first start after the deploy: a split dated before it holds no run. */
export const SPLIT_HOLD_FROM = 'splitHoldFrom'

/**
 * `numerator` and `denominator` are the ratio answered (after : before); null only for a `none` or `auto` answer of a hold whose ratio could not be
 * read, and every reader of an answer's ratio skips a null.
 */
export interface RunSplitAnswerRow {
  id: number; runId: number; ticker: string; effectiveOn: ISODate; numerator: number | null; denominator: number | null; kind: SplitAnswerKind
  sharesAfter: number | null; cashInLieuCents: number; sharesBefore: number; stateBefore: string | null
  createdAt: string; createdAtMs: number                                                    // createdAtMs: epoch ms
}
export type NewRunSplitAnswer = Omit<RunSplitAnswerRow, 'id' | 'createdAt' | 'createdAtMs'>

export interface RunSplitRepo {
  /** Ascending effectiveOn, then id. */
  listForRun(runId: number): Promise<RunSplitAnswerRow[]>
  /** Answers the new row's id; a second answer for the same run and day throws `DomainError('split-answered')`. */
  insert(a: NewRunSplitAnswer): Promise<number>
  /**
   * `insert` and, in the same transaction, the run's new state and the ledger row `ledger(id)` (none when it answers null): all or nothing, so
   * a failure leaves no answer, no ledger row and the old state. A mean reversion answer's write.
   */
  insertWithState(a: NewRunSplitAnswer, state: RunState, ledger: (answerId: number) => NewLedgerEntry | null): Promise<number>
  /** True when the run's answer with this id was deleted. */
  remove(runId: number, id: number): Promise<boolean>
  /** Whether the question for this run and split day was sent. */
  asked(runId: number, effectiveOn: ISODate): Promise<boolean>
  /** Idempotent. */
  markAsked(runId: number, effectiveOn: ISODate): Promise<void>
}
