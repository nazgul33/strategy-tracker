import { BrokerError } from '@st/brokers'
import type { BrokerSweepReason } from '../../pipeline/day'
import { todayEt } from '../ny-time'
import type { AccountReadState, ReadFailure } from './repo-types'

/** What the owner is told of a failed read: the first message, the day's reminder, or nothing. */
export type ReadTell = 'first' | 'again' | null

export const failureOf = (e: unknown): ReadFailure =>
  (e instanceof BrokerError ? e.kind : e instanceof Error && e.name === 'SecretsUnreadable' ? 'secrets' : 'error')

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

/**
 * A failed read. A refused login and credentials that do not open are the owner's to fix: any read counts them and they are told at once. Any
 * other failure counts only for a read of the app's own (not a live notice's) and is told at the second in a row. Once told, the message comes
 * again when the reason becomes one of the owner's, and as a reminder with the 20:10 read of a later New York day. An unchanged state is
 * answered as it is. The caller sets `toldAt` and `toldFailure` once the message is out.
 */
export function afterFailure(
  state: AccountReadState, i: { failure: ReadFailure; reason: BrokerSweepReason; nowMs: number },
): { state: AccountReadState; tell: ReadTell } {
  const owners = i.failure === 'login' || i.failure === 'secrets'
  if (!owners && i.reason === 'notice') return { state, tell: null }
  const failedAt = state.failedAt ?? i.nowMs
  const next: AccountReadState = { ...state, failures: state.failures + 1, failure: i.failure, failedAt }
  // A `toldAt` from before this outage belongs to an earlier one, whose "can be read again" reached no chat yet.
  if (next.toldAt === null || next.toldAt < failedAt) return { state: next, tell: owners || next.failures >= 2 ? 'first' : null }
  if (owners && i.failure !== next.toldFailure) return { state: next, tell: 'first' }
  const reminder = i.reason === 'evening' && todayEt(new Date(next.toldAt)) < todayEt(new Date(i.nowMs))
  return { state: next, tell: reminder ? 'again' : null }
}

/** A good read ends the outage; `recovered` when the owner was told of it. */
export function afterSuccess(state: AccountReadState, nowMs: number): { state: AccountReadState; recovered: boolean } {
  return { state: { ...NO_READS, lastReadAt: nowMs }, recovered: state.toldAt !== null }
}
