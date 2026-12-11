import type { ISODate } from '@st/core'

/** How a run's split was answered: the pre-fill taken, the owner's figures, "no split", or no shares held on the day (answered by itself). */
export type SplitAnswerKind = 'confirmed' | 'edited' | 'none' | 'auto'

/** The settings key that holds the New York day of the first start after the deploy: a split dated before it holds no run. */
export const SPLIT_HOLD_FROM = 'splitHoldFrom'

export interface RunSplitAnswerRow {
  id: number; runId: number; ticker: string; effectiveOn: ISODate; numerator: number; denominator: number; kind: SplitAnswerKind
  sharesAfter: number | null; cashInLieuCents: number; sharesBefore: number; stateBefore: string | null
  createdAt: string; createdAtMs: number                                                    // createdAtMs: epoch ms
}
export type NewRunSplitAnswer = Omit<RunSplitAnswerRow, 'id' | 'createdAt' | 'createdAtMs'>

export interface RunSplitRepo {
  /** Ascending effectiveOn, then id. */
  listForRun(runId: number): Promise<RunSplitAnswerRow[]>
  /** Answers the new row's id; a second answer for the same run and day throws `DomainError('split-answered')`. */
  insert(a: NewRunSplitAnswer): Promise<number>
  /** True when the run's answer with this id was deleted. */
  remove(runId: number, id: number): Promise<boolean>
  /** Whether the question for this run and split day was sent. */
  asked(runId: number, effectiveOn: ISODate): Promise<boolean>
  /** Idempotent. */
  markAsked(runId: number, effectiveOn: ISODate): Promise<void>
}
