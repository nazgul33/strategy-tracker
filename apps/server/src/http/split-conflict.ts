import { DomainError } from '@st/core'

/** The error codes of the split pause: a route answers each of them 409, not 422. */
export const SPLIT_CONFLICTS: readonly string[] = ['split-held', 'split-answered', 'split-fills-after', 'split-stale', 'split-answer-used', 'split-not-held', 'split-unanswered']

export const isSplitConflict = (e: unknown): boolean => e instanceof DomainError && SPLIT_CONFLICTS.includes(e.kind)

/** A refusal the owner can only wait out or answer first (a split hold, a closed run, a bucket another fill changed) is a 409; the rest is a 422. */
export const refusalStatus = (e: DomainError): 409 | 422 => (isSplitConflict(e) || e.kind === 'run-closed' || e.kind === 'bucket-changed' ? 409 : 422)
