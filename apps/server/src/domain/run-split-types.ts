import type { ISODate, RunState } from '@st/core'
import type { IbHoldEvidence } from './ib/repo-types'
import type { NewLedgerEntry } from './repo-types'
import type { JumpSeen } from './split-jump'

/** How a run's split was answered: the pre-fill taken, the owner's figures, "no split", or no shares held on the day (answered by itself). */
export type SplitAnswerKind = 'confirmed' | 'edited' | 'none' | 'auto'

/** The settings key that holds the New York day of the first start after the deploy: a split dated before it holds no run. */
export const SPLIT_HOLD_FROM = 'splitHoldFrom'
/** The same for an IB run: the New York day of the first start with the split pause. */
export const SPLIT_PAUSE_FROM = 'splitPauseFrom'

/** Why the app paused a run; a paused run without a cause was paused by the owner. */
export type RunPauseCause = 'split'
export type SplitFound = 'missing' | 'jump' | 'due' | 'pending' | 'recorded' | 'removed'
export type SplitClosedBy = 'answered' | 'resumed' | 'gone'
/** A split that stops a run, one per run and day; open while `closedAt` is null. Moments are epoch seconds. */
export interface SplitEventRow {
  runId: number; effectiveOn: ISODate; found: SplitFound; numerator: number | null; denominator: number | null
  seen: JumpSeen | null; was: 'active' | 'paused'; openedAt: number; toldAt: number | null; askedAt: number | null
  voidedIds: number[]; ordersWait: boolean; hadFills: boolean; closedAt: number | null; closedBy: SplitClosedBy | null
}
export interface SplitEventWrite {
  runId: number; effectiveOn: ISODate; found: SplitFound; numerator: number | null; denominator: number | null
  seen: JumpSeen | null; was: 'active' | 'paused'; hadFills: boolean; at: number
  /**
   * The open row of the same split under another day: it moves to `effectiveOn`. A row already at that day is replaced; the voided ids of an open
   * one join the moved row's, and a moved row without a ratio takes its ratio and `asked_at`.
   */
  movesFrom?: ISODate
  /** MR: the day whose `open` rows become `cancelled` with the reason `split`; their ids join `voidedIds`. */
  voidMrDay?: ISODate
  /**
   * IB: a new open hold, or `to-owner`: the open `split-suspected` hold turns into the owner's, or, beside an open `owner` hold, ends covering
   * no day.
   */
  ibHold?: { from: ISODate; as: 'owner' | IbHoldEvidence } | 'to-owner'
}
export interface SplitEventClose {
  closedBy: SplitClosedBy; at: number; found?: SplitFound
  /** Stored when known; a close without a ratio leaves the stored one. */
  numerator?: number | null; denominator?: number | null
  /** Active again, but only a run whose cause is `split`. */
  activate?: boolean
  /** IB: the open holds end on this day. */
  ibHoldEndsOn?: ISODate
}
export interface SplitEventRepo {
  /** Ascending day. */
  listForRun(runId: number): Promise<SplitEventRow[]>
  listOpen(): Promise<SplitEventRow[]>
  /**
   * One transaction. An active run becomes paused with the cause `split`. A closed row opens again: `closed_*`, `told_at`, `asked_at` and the
   * voided ids are cleared. An open row keeps them, but `asked_at` is cleared when a ratio is known that is not the stored one. A write without a
   * ratio leaves the stored ratio, also on a closed row that opens again. A write that pauses an active run clears `told_at` and `asked_at`.
   * Inside a caller's transaction that has already read, the caller must hold the run lock; otherwise this can fail: with a duplicate key, or, with
   * `innodb_snapshot_isolation` on, with an error that rolls the whole transaction back.
   */
  open(w: SplitEventWrite): Promise<SplitEventRow>
  /**
   * One transaction. Also rewrites `closed_by` of a closed row. False when there is no row.
   * Inside a caller's transaction that has already read, the caller must hold the run lock; otherwise this can answer false for a row written
   * since, or, with `innodb_snapshot_isolation` on, fail as `open` does.
   */
  close(runId: number, effectiveOn: ISODate, c: SplitEventClose): Promise<boolean>
  setTold(runId: number, effectiveOn: ISODate, at: number | null): Promise<void>
  setAsked(runId: number, effectiveOn: ISODate, at: number | null): Promise<void>
  setOrdersWait(runId: number, effectiveOn: ISODate, wait: boolean): Promise<void>
  /**
   * Stores a whole row as given and touches nothing else, in one transaction; for the first start, and for a split answered on a run that was
   * not stopped. With `cause`, a run that is paused gets it; its status, holds and marks stay. False, and nothing written, when the run has a
   * row of that day: so it can be repeated.
   * Inside a caller's transaction that has already read, the caller must hold the run lock; otherwise, with `innodb_snapshot_isolation` on, this
   * can fail as `open` does.
   */
  put(row: SplitEventRow, cause?: RunPauseCause): Promise<boolean>
  /** Sets `pause_line_on` to `day` when it is another day or null. `before` is the old value. */
  claimPauseLine(runId: number, day: ISODate): Promise<{ claimed: boolean; before: ISODate | null }>
  /** Puts `before` back, only while the claim of `day` stands. */
  restorePauseLine(runId: number, day: ISODate, before: ISODate | null): Promise<void>
}
/**
 * What is written in the same transaction as an answer: the run's answer with the id `replaces` is deleted first, and the event of `closes` is closed.
 * The lock contract of `SplitEventRepo.close` holds for it, and that of `open` for `remove` with `reopen`.
 */
export interface AnswerWrites { replaces?: number; closes?: SplitEventClose & { effectiveOn: ISODate } }
/** What taking back a mean reversion answer restores: the state before it and the reversing ledger row (null for no cash). */
export interface RunRestore { state: RunState; ledger: NewLedgerEntry | null }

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
  /**
   * One transaction: the answer and `and` (`AnswerWrites`). Answers the new row's id; a second answer for the same run and day throws
   * `DomainError('split-answered')`, unless the first is the one replaced.
   */
  insert(a: NewRunSplitAnswer, and?: AnswerWrites): Promise<number>
  /**
   * `insert` and, in the same transaction, the run's new state and the ledger row `ledger(id)` (none when it answers null): all or nothing, so
   * a failure leaves no answer, no ledger row and the old state. A mean reversion answer's write.
   */
  insertWithState(a: NewRunSplitAnswer, state: RunState, ledger: (answerId: number) => NewLedgerEntry | null, and?: AnswerWrites): Promise<number>
  /**
   * One transaction: true when the run's answer with this id was deleted, and then the event of `reopen` is opened and the state and ledger row
   * of `restore` are written with it. A failure leaves all of them as they were.
   */
  remove(runId: number, id: number, reopen?: SplitEventWrite, restore?: RunRestore): Promise<boolean>
  /** Whether the question for this run and split day was sent. */
  asked(runId: number, effectiveOn: ISODate): Promise<boolean>
  /** Idempotent. */
  markAsked(runId: number, effectiveOn: ISODate): Promise<void>
}
