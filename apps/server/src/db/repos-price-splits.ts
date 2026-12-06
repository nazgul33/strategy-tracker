import { eq, and, inArray, sql, getTableColumns } from 'drizzle-orm'
import { MAX_SPLIT_PART } from '@st/market-data'
import * as s from './schema'
import type { Db, DbOrTx, Tx } from './db-type'
import type { NewPendingSplit, NewPriceSplit, PriceSplitPendingRepo, PriceSplitRepo, PriceSplitRow, Ratio, SplitWrite } from '../domain/repo-types'
import { sameRatio } from '../domain/split-calendar'
import { adjustBarsBefore, adjustHistoryBefore } from './price-bar-adjust'
import { deadlockBackoffMs, isDeadlock, isDuplicateKey, normTicker, SPLIT_BAR_CHUNK, upsertBarRows, type BarRow } from './repos-bars'
import { writeClosing } from './repos-ib-settle'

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
 * What a write of members does: `record` (the tests' single-row write) adjusts no `price_history` row (`historyFrom` null) and amends
 * nothing; `recordGroup` adjusts the rows dated from `historyFrom` on.
 */
interface WriteMode { historyFrom: string | null; amend: boolean }

export function getPriceSplitRepos(
  db: Db,
  opts: { sleep?: (ms: number) => Promise<void>; random?: () => number } = {},
): { priceSplitRepo: PriceSplitRepo; priceSplitPendingRepo: PriceSplitPendingRepo } {
  const sleep = opts.sleep ?? Bun.sleep
  const random = opts.random ?? Math.random
  const splitAt = (ticker: string, effectiveOn: string) => and(eq(s.priceSplits.ticker, normTicker(ticker)), eq(s.priceSplits.effectiveOn, effectiveOn))

  // With no row to lock, two first writers of the same split both pass the locking read on compatible gap locks and deadlock on the
  // insert. The one rolled back tries again and finds the other's row. `barCoverageRepo.add` (`apps/server/src/db/repos-bars.ts`) says more.
  async function retrying<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run()
      } catch (e) {
        if (!isDeadlock(e) || attempt >= 5) throw e
        await sleep(deadlockBackoffMs(attempt, random))
      }
    }
  }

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

  async function writeGroup(
    rawTicker: string, splits: readonly NewPriceSplit[], bars: BarRow[], refs: readonly { tradeDate: string; price: bigint }[], mode: WriteMode,
  ): Promise<SplitWrite[]> {
    const ticker = normTicker(rawTicker)
    const members = [...splits].sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
    // Lock order within a group: a member's split row, then the ticker's `price_history` rows, then its `price_bar_tickers` row and candles, then
    // the next member's split row. `store` and `restart` lock the ticker's split rows first, in ascending day order, and only then its row and
    // candles, and a group takes its split rows in ascending day order too, so a writer waiting for a split row holds no candle or history lock
    // another one needs: no cycle (a deadlock between two first writers is the insert's, which `retrying` handles).
    return retrying(() => db.transaction(async (tx) => {
      const writes: (SplitWrite & { written: boolean })[] = []
      for (const member of members) writes.push(await writeMember(tx, ticker, member, mode))
      const written = writes.filter((w) => w.written)
      if (written.length > 0) {
        for (let i = 0; i < bars.length; i += SPLIT_BAR_CHUNK) await upsertBarRows(tx, bars.slice(i, i + SPLIT_BAR_CHUNK))
        for (const ref of refs.filter((r) => written.some((w) => w.effectiveOn === r.tradeDate))) {
          await tx.update(s.ibReferencePrices).set({ price: ref.price }).where(and(
            eq(s.ibReferencePrices.ticker, ticker), eq(s.ibReferencePrices.tradeDate, ref.tradeDate), eq(s.ibReferencePrices.source, 'last-close'),
          ))
        }
      }
      if (members.length > 0) {
        await tx.delete(s.priceSplitPending).where(and(eq(s.priceSplitPending.ticker, ticker), inArray(s.priceSplitPending.effectiveOn, members.map((m) => m.effectiveOn))))
      }
      return writes.map(({ written: _written, ...write }) => write)
    }))
  }

  const priceSplitRepo = {
    async listForTicker(ticker): Promise<PriceSplitRow[]> {
      // the time of the record is read as epoch milliseconds by the database, so that the connection's time zone does not matter
      const rows = await db.select({ ...getTableColumns(s.priceSplits), recordedAtMs: sql<string | number>`unix_timestamp(${s.priceSplits.recordedAt}) * 1000` })
        .from(s.priceSplits).where(eq(s.priceSplits.ticker, normTicker(ticker))).orderBy(s.priceSplits.effectiveOn)
      return rows.map((r) => ({ ...r, recordedAtMs: Number(r.recordedAtMs) }))
    },
    async record(split, bars, lastCloseRef): ReturnType<PriceSplitRepo['record']> {
      const [write] = await writeGroup(split.ticker, [split], bars, lastCloseRef ? [lastCloseRef] : [], { historyFrom: null, amend: false })
      return write!.outcome as 'recorded' | 'replaced-owner' | 'exists'
    },
    recordGroup: (ticker, splits, bars, refs, historyFrom) => writeGroup(ticker, splits, bars, refs, { historyFrom, amend: true }),
    async recordOwner(split, answer?) {
      const row = { ticker: normTicker(split.ticker), effectiveOn: split.effectiveOn, numerator: split.numerator, denominator: split.denominator, source: 'owner' as const }
      // A duplicate key of this insert alone means a row for that ticker and day exists: nothing is written. Any other error, a duplicate key
      // of the answer's own rows included, is the caller's.
      const insertRow = async (q: DbOrTx) => {
        try {
          await q.insert(s.priceSplits).values(row)
          return true
        } catch (e) {
          if (isDuplicateKey(e)) return false
          throw e
        }
      }
      if (answer === undefined) return { recorded: await insertRow(db), correctionId: null }
      return db.transaction(async (tx) => {
        if (!(await insertRow(tx))) return { recorded: false, correctionId: null }
        const { entry, replaceId, closing } = answer
        if (replaceId !== null) await tx.delete(s.ibCorrections).where(and(eq(s.ibCorrections.id, replaceId), eq(s.ibCorrections.runId, entry.runId)))
        const [inserted] = await tx.insert(s.ibCorrections).values(entry)
        if (closing !== undefined) await writeClosing(tx, entry.runId, closing)
        return { recorded: true, correctionId: inserted.insertId }
      })
    },
    async mergeOwner(ticker, ownerOn, providerOn, moves, close?) {
      return db.transaction(async (tx) => {
        const [res] = await tx.delete(s.priceSplits).where(and(splitAt(ticker, ownerOn), eq(s.priceSplits.source, 'owner')))
        if (res.affectedRows === 0) return false
        if (moves.length > 0) await tx.update(s.ibCorrections).set({ effectiveOn: providerOn }).where(inArray(s.ibCorrections.id, [...moves]))
        if (close !== undefined) await writeClosing(tx, close.runId, close.closing)
        return true
      })
    },
    async keepApart(ticker, ownerOn) {
      const [res] = await db.update(s.priceSplits).set({ keptApart: true }).where(and(splitAt(ticker, ownerOn), eq(s.priceSplits.source, 'owner')))
      return res.affectedRows > 0
    },
    async removeOwner(ticker, effectiveOn, close?) {
      const remove = async (q: DbOrTx) => {
        const [res] = await q.delete(s.priceSplits).where(and(splitAt(ticker, effectiveOn), eq(s.priceSplits.source, 'owner')))
        return res.affectedRows > 0
      }
      if (close === undefined) return remove(db)
      return db.transaction(async (tx) => {
        if (!(await remove(tx))) return false
        await writeClosing(tx, close.runId, close.closing)
        return true
      })
    },
  } satisfies PriceSplitRepo

  const pendingAt = (ticker: string, days: readonly string[]) => and(eq(s.priceSplitPending.ticker, normTicker(ticker)), inArray(s.priceSplitPending.effectiveOn, [...days]))
  const priceSplitPendingRepo = {
    async list(ticker) {
      // the times are read as epoch milliseconds by the database, so that the connection's time zone does not matter
      const rows = await db.select({
        ...getTableColumns(s.priceSplitPending),
        firstSeenAtMs: sql<string | number>`unix_timestamp(${s.priceSplitPending.firstSeenAt}) * 1000`,
        lastTriedAtMs: sql<string | number>`unix_timestamp(${s.priceSplitPending.lastTriedAt}) * 1000`,
      }).from(s.priceSplitPending).where(eq(s.priceSplitPending.ticker, normTicker(ticker))).orderBy(s.priceSplitPending.effectiveOn)
      return rows.map(({ firstSeenAt: _first, lastTriedAt: _last, ...r }) => ({ ...r, firstSeenAtMs: Number(r.firstSeenAtMs), lastTriedAtMs: Number(r.lastTriedAtMs) }))
    },
    async tickers() {
      const rows = await db.selectDistinct({ ticker: s.priceSplitPending.ticker }).from(s.priceSplitPending).orderBy(s.priceSplitPending.ticker)
      return rows.map((r) => r.ticker)
    },
    async put(rows: readonly NewPendingSplit[]) {
      if (rows.length === 0) return
      await db.insert(s.priceSplitPending).values(rows.map((r) => ({ ...r, ticker: normTicker(r.ticker) }))).onDuplicateKeyUpdate({
        set: { numerator: sql`values(${s.priceSplitPending.numerator})`, denominator: sql`values(${s.priceSplitPending.denominator})`, lastTriedAt: sql`now()` },
      })
    },
    async tried(ticker, days) {
      if (days.length === 0) return
      await db.update(s.priceSplitPending).set({ lastTriedAt: sql`now()` }).where(pendingAt(ticker, days))
    },
    async remove(ticker, days) {
      if (days.length === 0) return
      await db.delete(s.priceSplitPending).where(pendingAt(ticker, days))
    },
  } satisfies PriceSplitPendingRepo

  return { priceSplitRepo, priceSplitPendingRepo }
}
