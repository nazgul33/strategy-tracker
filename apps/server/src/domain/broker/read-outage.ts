import type { AccountReadState } from './repo-types'

export const NO_READS: AccountReadState = { lastReadAt: null, failedAt: null, failures: 0, failure: null, toldAt: null, toldFailure: null }

const NO_OUTAGE = { failedAt: null, failures: 0, failure: null, toldAt: null, toldFailure: null } as const

/**
 * What a stored state still says when the oldest run that is not closed on the account dates from `runsSince`: a good read, an outage or a message
 * from before then concerned no run that waits for fills, so it is dropped.
 */
export function stateSince(state: AccountReadState | null, runsSince: number): AccountReadState {
  const s = state ?? NO_READS
  const old = (at: number | null): boolean => at !== null && at < runsSince
  return {
    ...s,
    lastReadAt: old(s.lastReadAt) ? null : s.lastReadAt,
    ...(old(s.failedAt) ? NO_OUTAGE : old(s.toldAt) ? { toldAt: null, toldFailure: null } : {}),
  }
}
