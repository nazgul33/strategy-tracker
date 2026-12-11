import { eq, and, inArray } from 'drizzle-orm'
import { MAX_SPLIT_PART } from '@st/market-data'
import * as s from './schema'
import type { Db, Tx } from './db-type'
import type { NewPriceSplit, Ratio, SplitWrite } from '../domain/repo-types'
import { sameRatio } from '../domain/split-calendar'
import { adjustBarsBefore, adjustHistoryBefore } from './price-bar-adjust'
import { normTicker, SPLIT_BAR_CHUNK, upsertBarRows, type BarRow } from './repos-bars'

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b))

/**
 * Old over new as a split to adjust by: { numerator: now.n * old.d, denominator: now.d * old.n } in lowest terms (2-for-1 → 3-for-1:
 * { 3, 2 }, prices × 2/3); throws when a part exceeds MAX_SPLIT_PART.
 */
export function amendmentRatio(old: Ratio, now: Ratio): Ratio {
  const n = BigInt(now.numerator) * BigInt(old.denominator)
  const d = BigInt(now.denominator) * BigInt(old.numerator)
  const g = gcd(n, d)
  const max = BigInt(MAX_SPLIT_PART)
  if (g === 0n || n / g > max || d / g > max) {
    throw new Error(`the amendment of ${old.numerator}-for-${old.denominator} to ${now.numerator}-for-${now.denominator} cannot be written within ${MAX_SPLIT_PART}`)
  }
  return { numerator: Number(n / g), denominator: Number(d / g) }
}

/**
 * What a write of members does: the tests' single-row write adjusts no `price_history` row (`historyFrom` null) and amends
 * nothing; `recordGroup` adjusts the rows dated from `historyFrom` on.
 */
export interface WriteMode { historyFrom: string | null; amend: boolean }

export const splitAt = (ticker: string, effectiveOn: string) => and(eq(s.priceSplits.ticker, normTicker(ticker)), eq(s.priceSplits.effectiveOn, effectiveOn))

/**
 * The write of a provider's splits of one ticker. `retry` runs the transaction again after a deadlock: with no row to lock, two first
 * writers of the same split both pass the locking read on compatible gap locks and deadlock on the insert; the one rolled back tries again
 * and finds the other's row. `barCoverageRepo.add` (`apps/server/src/db/repos-bars.ts`) says more.
 */
export function makeSplitWriter(db: Db, retry: <T>(run: () => Promise<T>) => Promise<T>) {
  // One member, under its row's lock: what it did and the ratio the ticker's prices are put into the terms of.
  async function writeMember(tx: Tx, ticker: string, member: NewPriceSplit, mode: WriteMode): Promise<SplitWrite & { written: boolean }> {
    const { effectiveOn } = member
    const at = splitAt(ticker, effectiveOn)
    // The locking read is what tells the outcomes apart: a second writer of the same split waits here and then finds the provider's row.
    const [row] = await tx.select({ source: s.priceSplits.source, numerator: s.priceSplits.numerator, denominator: s.priceSplits.denominator })
      .from(s.priceSplits).where(at).for('update')
    if (row?.source === 'provider' && (!mode.amend || sameRatio(row, member, 0))) return { effectiveOn, outcome: 'exists', amendedFrom: null, adjusted: 0, written: false }
    const provider = { numerator: member.numerator, denominator: member.denominator, source: 'provider' as const }
    // the member's own ticker may be unnormalized: only its ratio is taken
    let by: Ratio = { numerator: member.numerator, denominator: member.denominator }
    let outcome: SplitWrite['outcome'] = 'recorded'
    let amendedFrom: Ratio | null = null
    if (row?.source === 'provider') {
      by = amendmentRatio(row, member)
      outcome = 'amended'
      amendedFrom = { numerator: row.numerator, denominator: row.denominator }
      await tx.update(s.priceSplits).set({ numerator: member.numerator, denominator: member.denominator }).where(at)
    } else if (row) {
      outcome = 'replaced-owner'
      await tx.update(s.priceSplits).set({ ...provider, keptApart: false }).where(at)
    } else {
      await tx.insert(s.priceSplits).values({ ticker, effectiveOn, ...provider })
    }
    // an owner's split (recordOwner) moves no price; the provider's split puts the stored prices and candles of the days before it into its terms
    const adjusted = mode.historyFrom !== null ? await adjustHistoryBefore(tx, { ticker, effectiveOn, ...by, from: mode.historyFrom }) : 0
    await adjustBarsBefore(tx, { ticker, effectiveOn, ...by })
    return { effectiveOn, outcome, amendedFrom, adjusted, written: true }
  }

  async function writeGroup(rawTicker: string, splits: readonly NewPriceSplit[], bars: BarRow[], mode: WriteMode): Promise<SplitWrite[]> {
    const ticker = normTicker(rawTicker)
    const members = [...splits].sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
    // Lock order within a group: a member's split row, then the ticker's `price_history` rows, then its `price_bar_tickers` row and candles, then
    // the next member's split row. `store` and `restart` lock the ticker's split rows first, in ascending day order, and only then its row and
    // candles, and a group takes its split rows in ascending day order too, so a writer waiting for a split row holds no candle or history lock
    // another one needs: no cycle (a deadlock between two first writers is the insert's, which `retry` handles).
    return retry(() => db.transaction(async (tx) => {
      const writes: (SplitWrite & { written: boolean })[] = []
      for (const member of members) writes.push(await writeMember(tx, ticker, member, mode))
      const written = writes.filter((w) => w.written)
      if (written.length > 0) {
        for (let i = 0; i < bars.length; i += SPLIT_BAR_CHUNK) await upsertBarRows(tx, bars.slice(i, i + SPLIT_BAR_CHUNK))
      }
      if (members.length > 0) {
        await tx.delete(s.priceSplitPending).where(and(eq(s.priceSplitPending.ticker, ticker), inArray(s.priceSplitPending.effectiveOn, members.map((m) => m.effectiveOn))))
      }
      return writes.map(({ written: _written, ...write }) => write)
    }))
  }

  return { writeGroup }
}
