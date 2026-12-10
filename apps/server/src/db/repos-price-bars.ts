import { and, asc, eq, getTableColumns, gte, inArray, lte, max, sql } from 'drizzle-orm'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import * as s from './schema'
import type { Db, DbOrTx } from './db-type'
import { deadlockBackoffMs, isDeadlock, normTicker } from './repos-bars'
import type { CollectOutcome } from '../market/price-bars'
import type { HoldEvidence, PriceBarRepo, PriceBarStatusRow } from '../domain/repo-types'

// A backfill is about 12,000 rows; they are written this many to a statement.
const BAR_CHUNK = 500

function splitsKey(rows: readonly { effectiveOn: string; numerator: number; denominator: number; source: 'provider' | 'owner' }[]): string {
  return rows.filter((r) => r.source === 'provider').map((r) => `${r.effectiveOn}:${r.numerator}/${r.denominator}`).join(',')
}

async function writeBars(q: DbOrTx, ticker: string, size: BarSize, bars: readonly IntradayBar[], today: string): Promise<void> {
  const row = (b: IntradayBar) => ({
    ticker, barSize: size, startAt: b.startAt, tradeDate: b.tradeDate, session: b.session,
    open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume,
  })
  const current = bars.filter((b) => b.tradeDate === today)
  const earlier = bars.filter((b) => b.tradeDate !== today)
  for (let i = 0; i < current.length; i += BAR_CHUNK) {
    await q.insert(s.priceBars).values(current.slice(i, i + BAR_CHUNK).map(row)).onDuplicateKeyUpdate({
      set: {
        tradeDate: sql`values(${s.priceBars.tradeDate})`, session: sql`values(${s.priceBars.session})`,
        open: sql`values(${s.priceBars.open})`, high: sql`values(${s.priceBars.high})`,
        low: sql`values(${s.priceBars.low})`, close: sql`values(${s.priceBars.close})`,
        volume: sql`values(${s.priceBars.volume})`, fetchedAt: sql`now()`,
      },
    })
  }
  for (let i = 0; i < earlier.length; i += BAR_CHUNK) {
    // a row that is there stays as it is: the update assigns the key column its own value
    await q.insert(s.priceBars).values(earlier.slice(i, i + BAR_CHUNK).map(row)).onDuplicateKeyUpdate({ set: { ticker: sql`${s.priceBars.ticker}` } })
  }
}

const lockSplits = (tx: DbOrTx, ticker: string) =>
  tx.select({ effectiveOn: s.priceSplits.effectiveOn, numerator: s.priceSplits.numerator, denominator: s.priceSplits.denominator, source: s.priceSplits.source })
    .from(s.priceSplits).where(eq(s.priceSplits.ticker, ticker)).orderBy(asc(s.priceSplits.effectiveOn)).for('update')

// the outcomes a stored text may read as; any other text (a value from a later version) reads as none
const OUTCOMES: Record<CollectOutcome, true> = { stored: true, 'split-pending': true, 'splits-changed': true, 'terms-changed': true, gap: true, failed: true, 'no-data': true }
const asOutcome = (text: string | null): CollectOutcome | undefined => (text !== null && Object.hasOwn(OUTCOMES, text) ? (text as CollectOutcome) : undefined)

const NOT_HELD = { heldAt: null, heldCompared: null, heldDiffered: null, heldFactorPpm: null, heldThrough: null, askedAt: null }

export function getPriceBarRepos(
  db: Db,
  opts: { sleep?: (ms: number) => Promise<void>; random?: () => number } = {},
) {
  const sleep = opts.sleep ?? Bun.sleep
  const random = opts.random ?? Math.random
  // a split being recorded and a store or restart of the same ticker can lock each other once; the one rolled back tries again
  const retryDeadlocks = async <T>(run: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run()
      } catch (e) {
        if (!isDeadlock(e) || attempt >= 5) throw e
        await sleep(deadlockBackoffMs(attempt, random))
      }
    }
  }
  const inSize = (ticker: string, size: BarSize) => and(eq(s.priceBars.ticker, ticker), eq(s.priceBars.barSize, size))
  const closesOn = async (ticker: string, size: BarSize, startAts: readonly number[]): Promise<Map<number, bigint>> => {
    if (!startAts.length) return new Map()
    const rows = await db.select({ startAt: s.priceBars.startAt, close: s.priceBars.close }).from(s.priceBars)
      .where(and(inSize(normTicker(ticker), size), inArray(s.priceBars.startAt, [...startAts]))).orderBy(asc(s.priceBars.startAt))
    return new Map(rows.map((r) => [r.startAt, r.close]))
  }

  const priceBarRepo = {
    async store(ticker, size, bars, today, expectSplits) {
      const t = normTicker(ticker)
      return retryDeadlocks(() => db.transaction(async (tx) => {
        // The locking read of the ticker's split rows (MariaDB has no FOR SHARE) is what makes the comparison hold until the
        // commit: a split being recorded either has committed (this read waits for it and sees it) or waits for this commit,
        // and its adjustment then covers the rows written here. With no row, the lock is a gap lock, which still stops the insert.
        // The guard relies on those gap locks, so on the REPEATABLE READ isolation level the app runs at (READ COMMITTED takes none).
        const splits = await lockSplits(tx, t)
        if (splitsKey(splits) !== expectSplits) return 'splits-changed' as const
        await writeBars(tx, t, size, bars, today)
        return 'stored' as const
      }))
    },
    async providerSplitsKey(ticker) {
      return splitsKey(await db.select().from(s.priceSplits).where(eq(s.priceSplits.ticker, normTicker(ticker))).orderBy(asc(s.priceSplits.effectiveOn)))
    },
    closesOn,
    async newestStart(ticker, size) {
      const [row] = await db.select({ newest: max(s.priceBars.startAt) }).from(s.priceBars).where(inSize(normTicker(ticker), size))
      return row?.newest ?? null
    },
    async barsOn(ticker, tradeDates) {
      if (!tradeDates.length) return []
      return db.select({ startAt: s.priceBars.startAt, tradeDate: s.priceBars.tradeDate, session: s.priceBars.session, high: s.priceBars.high, close: s.priceBars.close })
        .from(s.priceBars).where(and(inSize(normTicker(ticker), '30m'), inArray(s.priceBars.tradeDate, [...tradeDates]))).orderBy(asc(s.priceBars.startAt))
    },
    async simBars(ticker, from, to) {
      // at one start the 30-minute candle comes first, which neither the text nor the enum order of the size gives
      return db.select({ size: s.priceBars.barSize, startAt: s.priceBars.startAt, tradeDate: s.priceBars.tradeDate, session: s.priceBars.session, open: s.priceBars.open, high: s.priceBars.high, close: s.priceBars.close })
        .from(s.priceBars).where(and(eq(s.priceBars.ticker, normTicker(ticker)), inArray(s.priceBars.barSize, ['30m', '1h']), gte(s.priceBars.tradeDate, from), lte(s.priceBars.tradeDate, to)))
        .orderBy(asc(s.priceBars.startAt), sql`${s.priceBars.barSize} = '1h'`)
    },
    async restart(ticker, today) {
      const t = normTicker(ticker)
      return retryDeadlocks(() => db.transaction(async (tx) => {
        // the split rows first, as store reads them: a split being recorded either has committed before the deletion or waits for it
        await lockSplits(tx, t)
        const [row] = await tx.select({ heldAt: s.priceBarTickers.heldAt }).from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, t)).for('update')
        if (!row) return 'not-found' as const
        if (row.heldAt === null) return 'not-held' as const
        await tx.delete(s.priceBars).where(eq(s.priceBars.ticker, t))
        await tx.update(s.priceBarTickers).set({ ...NOT_HELD, backfilled30mAt: null, backfilled1hAt: null, restartedOn: today, releasedAt: null }).where(eq(s.priceBarTickers.ticker, t))
        return 'restarted' as const
      }))
    },
    async remove(ticker, expect) {
      const t = normTicker(ticker)
      return retryDeadlocks(() => db.transaction(async (tx) => {
        // the same order as restart and store: the split rows, then the ticker's row, then its candles
        await lockSplits(tx, t)
        const [row] = await tx.select({ simUsedOn: s.priceBarTickers.simUsedOn, usedOn: s.priceBarTickers.usedOn, removalToldOn: s.priceBarTickers.removalToldOn })
          .from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, t)).for('update')
        if (!row) return false
        if (expect && (row.simUsedOn !== expect.simUsedOn || row.usedOn !== expect.usedOn || row.removalToldOn !== expect.removalToldOn)) return false
        await tx.delete(s.priceBars).where(eq(s.priceBars.ticker, t))
        await tx.delete(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, t))
        return true
      }))
    },
    async status(only?: string): Promise<PriceBarStatusRow[]> {
      const t0 = only === undefined ? undefined : normTicker(only)
      // the time of the hold is read as epoch milliseconds by the database, so that the connection's time zone does not matter
      const tickers = await db.select({
        ...getTableColumns(s.priceBarTickers),
        heldAtMs: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.heldAt}) * 1000`,
        askedAtMs: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.askedAt}) * 1000`,
        backfilled30mAtMs: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.backfilled30mAt}) * 1000`,
        createdAtMs: sql<string | number>`unix_timestamp(${s.priceBarTickers.createdAt}) * 1000`,
        lastOutcomeAtMs: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.lastOutcomeAt}) * 1000`,
        releasedAtMs: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.releasedAt}) * 1000`,
      })
        .from(s.priceBarTickers).where(t0 === undefined ? undefined : eq(s.priceBarTickers.ticker, t0)).orderBy(asc(s.priceBarTickers.ticker))
      const is30m = sql`${s.priceBars.barSize} = '30m'`
      const counts = await db.select({
        ticker: s.priceBars.ticker,
        count30m: sql<string>`sum(${is30m})`,
        count1h: sql<string>`sum(not (${is30m}))`,
        oldest30m: sql<string | null>`min(case when ${is30m} then ${s.priceBars.startAt} end)`,
        newest30m: sql<string | null>`max(case when ${is30m} then ${s.priceBars.startAt} end)`,
        newestTradeDate30m: sql<string | null>`max(case when ${is30m} then ${s.priceBars.tradeDate} end)`,
      }).from(s.priceBars).where(t0 === undefined ? undefined : eq(s.priceBars.ticker, t0)).groupBy(s.priceBars.ticker)
      const byTicker = new Map(counts.map((c) => [c.ticker, c]))
      const num = (v: string | number | null | undefined) => (v === null || v === undefined ? null : Number(v))
      return tickers.map((t) => {
        const c = byTicker.get(t.ticker)
        return {
          ticker: t.ticker, source: t.source,
          count30m: num(c?.count30m) ?? 0, count1h: num(c?.count1h) ?? 0,
          oldest30m: num(c?.oldest30m), newest30m: num(c?.newest30m), newestTradeDate30m: c?.newestTradeDate30m ?? null,
          backfilled30m: t.backfilled30mAt !== null, backfilled30mAt: num(t.backfilled30mAtMs), backfilled1h: t.backfilled1hAt !== null, held: t.heldAt !== null,
          simUsedOn: t.simUsedOn, usedOn: t.usedOn, removalToldOn: t.removalToldOn,
          hold: t.heldAt === null ? null : { at: Number(t.heldAtMs), compared: t.heldCompared, differed: t.heldDiffered, factorPpm: t.heldFactorPpm, through: t.heldThrough },
          askedAt: num(t.askedAtMs), restartedOn: t.restartedOn, createdAt: Number(t.createdAtMs),
          lastOutcome: asOutcome(t.lastOutcome), lastOutcomeAt: num(t.lastOutcomeAtMs), failStreak: t.failStreak, releasedAt: num(t.releasedAtMs),
        }
      })
    },
    tickers: {
      async ensure(ticker, source) {
        await db.insert(s.priceBarTickers).values({ ticker: normTicker(ticker), source }).onDuplicateKeyUpdate({ set: { source: sql`values(${s.priceBarTickers.source})` } })
      },
      async useForSim(ticker, today) {
        const t = normTicker(ticker)
        // The connection counts matched rows, so an update that changes no column answers like an insert: the bare insert tells them
        // apart. A row deleted between the insert and the update (a removal) is made again by the next round.
        for (let attempt = 1; ; attempt++) {
          const made = await retryDeadlocks(async () => {
            const [res] = await db.insert(s.priceBarTickers).ignore().values({ ticker: t, source: 'sim', simUsedOn: today })
            return res.affectedRows > 0
          })
          if (made) return 'made'
          const [res] = await db.update(s.priceBarTickers).set({ simUsedOn: today, removalToldOn: null }).where(eq(s.priceBarTickers.ticker, t))
          if (res.affectedRows > 0) return 'existed'
          if (attempt >= 5) throw new Error(`useForSim: no row for ${t} after ${attempt} rounds`)
        }
      },
      async dropIfEmpty(ticker) {
        const t = normTicker(ticker)
        return retryDeadlocks(() => db.transaction(async (tx) => {
          await lockSplits(tx, t)
          const [row] = await tx.select({ ticker: s.priceBarTickers.ticker }).from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, t)).for('update')
          if (!row) return false
          const [bar] = await tx.select({ startAt: s.priceBars.startAt }).from(s.priceBars).where(eq(s.priceBars.ticker, t)).limit(1)
          if (bar) return false
          await tx.delete(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, t))
          return true
        }))
      },
      async simTickers(from) {
        const rows = await db.select({ ticker: s.priceBarTickers.ticker }).from(s.priceBarTickers)
          .where(gte(s.priceBarTickers.simUsedOn, from)).orderBy(asc(s.priceBarTickers.ticker))
        return rows.map((r) => r.ticker)
      },
      async setUse(ticker, use) {
        const set = {
          ...(use.usedOn !== undefined ? { usedOn: use.usedOn } : {}),
          ...(use.removalToldOn !== undefined ? { removalToldOn: use.removalToldOn } : {}),
        }
        if (Object.keys(set).length === 0) return
        await db.update(s.priceBarTickers).set(set).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
      },
      async markBackfilled(ticker, size) {
        const at = size === '30m' ? { backfilled30mAt: sql`now()` } : { backfilled1hAt: sql`now()` }
        // the connection counts matched rows, so an existing row answers true even when its stamp is unchanged
        const [res] = await db.update(s.priceBarTickers).set(at).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
        return res.affectedRows > 0
      },
      async unmark(ticker, size) {
        const cleared = size === '30m' ? { backfilled30mAt: null } : { backfilled1hAt: null }
        await db.update(s.priceBarTickers).set(cleared).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
      },
      async get(ticker) {
        // read as epoch milliseconds by the database, so that the connection's time zone does not matter
        const [row] = await db.select({
          at30: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.backfilled30mAt}) * 1000`,
          at1h: s.priceBarTickers.backfilled1hAt,
          heldAt: s.priceBarTickers.heldAt,
          heldThrough: s.priceBarTickers.heldThrough,
          askedAt: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.askedAt}) * 1000`,
          restartedOn: s.priceBarTickers.restartedOn,
        }).from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
        if (!row) return null
        const at30 = row.at30 === null ? null : Number(row.at30)
        return {
          backfilled30m: at30 !== null, backfilled1h: row.at1h !== null, backfilled30mAt: at30, held: row.heldAt !== null, heldThrough: row.heldThrough,
          askedAt: row.askedAt === null ? null : Number(row.askedAt), restartedOn: row.restartedOn,
        }
      },
      async markAsked(ticker) {
        await db.update(s.priceBarTickers).set({ askedAt: sql`now()` }).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
      },
      async hold(ticker: string, evidence?: HoldEvidence) {
        // an existing row keeps the time of its first hold and its source; no row is made with the source run;
        // given evidence replaces the figures and keeps the later of the two days (a null day leaves the stored one), none leaves them
        const t = normTicker(ticker)
        // One statement, written out by hand: the assignments of an ON DUPLICATE KEY UPDATE are evaluated left to right, each seeing
        // the columns the earlier ones changed, so `asked_at` (a new hold, the ticker not held yet, starts with no question asked) must
        // come before `held_at` is stamped. Drizzle's `onDuplicateKeyUpdate` emits them in the table's column order (held_at first), so
        // it cannot say this. One statement takes no gap lock of an update before its insert, so two first holds cannot deadlock by design.
        const columns = evidence ? sql`, held_compared, held_differed, held_factor_ppm, held_through` : sql``
        const values = evidence ? sql`, ${evidence.compared}, ${evidence.differed}, ${evidence.factorPpm}, ${evidence.through}` : sql``
        const figures = evidence
          ? sql`, held_compared = values(held_compared), held_differed = values(held_differed), held_factor_ppm = values(held_factor_ppm),
            held_through = coalesce(greatest(held_through, values(held_through)), held_through, values(held_through))`
          : sql``
        // greatest() is null when either day is, and the coalesce then keeps the one that is there
        await retryDeadlocks(() => db.execute(sql`
          insert into ${s.priceBarTickers} (ticker, source, held_at${columns}) values (${t}, 'run', now()${values})
          on duplicate key update asked_at = if(held_at is null, null, asked_at), held_at = coalesce(held_at, now()), released_at = null${figures}`))
      },
      async release(ticker) {
        await db.update(s.priceBarTickers).set({ ...NOT_HELD, releasedAt: sql`now()` }).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
      },
      async recordOutcome(ticker, outcome) {
        const streak = outcome === 'failed' || outcome === 'no-data' ? sql`${s.priceBarTickers.failStreak} + 1` : sql`0`
        await db.update(s.priceBarTickers).set({ lastOutcome: outcome, lastOutcomeAt: sql`now()`, failStreak: streak }).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
      },
      async withSource(source) {
        const rows = await db.select({ ticker: s.priceBarTickers.ticker }).from(s.priceBarTickers).where(eq(s.priceBarTickers.source, source)).orderBy(asc(s.priceBarTickers.ticker))
        return rows.map((r) => r.ticker)
      },
      async clearReleased(ticker, releasedAt) {
        await db.update(s.priceBarTickers).set({ releasedAt: null })
          .where(and(eq(s.priceBarTickers.ticker, normTicker(ticker)), sql`unix_timestamp(${s.priceBarTickers.releasedAt}) * 1000 = ${releasedAt}`))
      },
    },
  } satisfies PriceBarRepo

  return { priceBarRepo }
}
