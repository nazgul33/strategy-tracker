import type { Bucket, ClosedBucket, RunState } from '@st/core'

// bigints are stored as strings in mr_runs.state_json
type StoredBucket = Omit<Bucket, 'buyPrice'> & { buyPrice?: string | null }
type StoredClosed = Omit<ClosedBucket, 'buyPrice' | 'soldPrice'> & { buyPrice: string; soldPrice: string }
interface StoredState { buckets?: StoredBucket[]; cashCents: number; closed?: StoredClosed[]; ages?: Record<string, number> }

/** A mean reversion state as `mr_runs.state_json` keeps it: the bigints as strings. */
export function serializeState(state: RunState): string {
  return JSON.stringify(state, (_, v) => typeof v === 'bigint' ? v.toString() : v)
}

/** The state of a `serializeState` string: the bigints and the age keys rehydrated. */
export function parseState(json: string): RunState {
  const raw: StoredState = JSON.parse(json)
  const ages: Record<number, number> = {}
  for (const k of Object.keys(raw.ages ?? {})) ages[Number(k)] = raw.ages![k]
  return {
    buckets: (raw.buckets ?? []).map((b) => ({ ...b, buyPrice: BigInt(b.buyPrice ?? 0) })),
    cashCents: raw.cashCents,
    closed: (raw.closed ?? []).map((c) => ({ ...c, buyPrice: BigInt(c.buyPrice), soldPrice: BigInt(c.soldPrice) })),
    ages,
  }
}
