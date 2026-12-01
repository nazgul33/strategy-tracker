import { and, asc, desc, eq, getTableColumns, inArray, isNull, lte, max, sql } from 'drizzle-orm'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import * as s from './schema'
import type { Db, DbOrTx } from './db-type'
import { deadlockBackoffMs, isDeadlock, normTicker } from './repos-bars'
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
    async lastRegularCloses(ticker, days, through?: string) {
      const t = normTicker(ticker)
      const regular30m = and(inSize(t, '30m'), eq(s.priceBars.session, 'regular'), through === undefined ? undefined : lte(s.priceBars.tradeDate, through))
      const newest = await db.select({ tradeDate: s.priceBars.tradeDate, startAt: max(s.priceBars.startAt) }).from(s.priceBars).where(regular30m)
        .groupBy(s.priceBars.tradeDate).orderBy(desc(s.priceBars.tradeDate)).limit(days)
      if (!newest.length) return []
      const closes = await closesOn(t, '30m', newest.map((r) => r.startAt!))
      // a candle that a restart removed between the two reads has no close: the date is left out
      return newest.flatMap((r) => {
        const close = closes.get(r.startAt!)
        return close === undefined ? [] : [{ tradeDate: r.tradeDate, close }]
      })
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
        await tx.update(s.priceBarTickers).set({ ...NOT_HELD, backfilled30mAt: null, backfilled1hAt: null, restartedOn: today }).where(eq(s.priceBarTickers.ticker, t))
        return 'restarted' as const
      }))
    },
    async status(): Promise<PriceBarStatusRow[]> {
      // the time of the hold is read as epoch milliseconds by the database, so that the connection's time zone does not matter
      const tickers = await db.select({
        ...getTableColumns(s.priceBarTickers),
        heldAtMs: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.heldAt}) * 1000`,
        askedAtMs: sql<string | number | null>`unix_timestamp(${s.priceBarTickers.askedAt}) * 1000`,
      })
        .from(s.priceBarTickers).orderBy(asc(s.priceBarTickers.ticker))
      const is30m = sql`${s.priceBars.barSize} = '30m'`
      const counts = await db.select({
        ticker: s.priceBars.ticker,
        count30m: sql<string>`sum(${is30m})`,
        count1h: sql<string>`sum(not (${is30m}))`,
        oldest30m: sql<string | null>`min(case when ${is30m} then ${s.priceBars.startAt} end)`,
        newest30m: sql<string | null>`max(case when ${is30m} then ${s.priceBars.startAt} end)`,
        newestTradeDate30m: sql<string | null>`max(case when ${is30m} then ${s.priceBars.tradeDate} end)`,
      }).from(s.priceBars).groupBy(s.priceBars.ticker)
      const byTicker = new Map(counts.map((c) => [c.ticker, c]))
      const num = (v: string | number | null | undefined) => (v === null || v === undefined ? null : Number(v))
      return tickers.map((t) => {
        const c = byTicker.get(t.ticker)
        return {
          ticker: t.ticker, source: t.source,
          count30m: num(c?.count30m) ?? 0, count1h: num(c?.count1h) ?? 0,
          oldest30m: num(c?.oldest30m), newest30m: num(c?.newest30m), newestTradeDate30m: c?.newestTradeDate30m ?? null,
          backfilled30m: t.backfilled30mAt !== null, backfilled1h: t.backfilled1hAt !== null, held: t.heldAt !== null,
          hold: t.heldAt === null ? null : { at: Number(t.heldAtMs), compared: t.heldCompared, differed: t.heldDiffered, factorPpm: t.heldFactorPpm },
          askedAt: num(t.askedAtMs), restartedOn: t.restartedOn,
        }
      })
    },
    tickers: {
      async ensure(ticker, source) {
        await db.insert(s.priceBarTickers).values({ ticker: normTicker(ticker), source }).onDuplicateKeyUpdate({ set: { source: sql`values(${s.priceBarTickers.source})` } })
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
        const figures = evidence ? { heldCompared: evidence.compared, heldDiffered: evidence.differed, heldFactorPpm: evidence.factorPpm, heldThrough: evidence.through } : {}
        const t = normTicker(ticker)
        // two first holds of a ticker with no row both take the gap lock of the update below and then wait for each other's: the one
        // rolled back tries again and finds the row
        await retryDeadlocks(() => db.transaction(async (tx) => {
          // a new hold (the ticker is not held yet) starts with no question asked: its own statement, before the upsert stamps held_at
          await tx.update(s.priceBarTickers).set({ askedAt: null }).where(and(eq(s.priceBarTickers.ticker, t), isNull(s.priceBarTickers.heldAt)))
          await tx.insert(s.priceBarTickers).values({ ticker: t, source: 'run', heldAt: sql`now()`, ...figures })
            .onDuplicateKeyUpdate({
              set: {
                heldAt: sql`coalesce(${s.priceBarTickers.heldAt}, now())`,
                ...(evidence ? {
                  heldCompared: sql`values(${s.priceBarTickers.heldCompared})`, heldDiffered: sql`values(${s.priceBarTickers.heldDiffered})`,
                  heldFactorPpm: sql`values(${s.priceBarTickers.heldFactorPpm})`,
                  // greatest() is null when either day is, and the coalesce then keeps the one that is there
                  heldThrough: sql`coalesce(greatest(${s.priceBarTickers.heldThrough}, values(${s.priceBarTickers.heldThrough})), ${s.priceBarTickers.heldThrough}, values(${s.priceBarTickers.heldThrough}))`,
                } : {}),
              },
            })
        }))
      },
      async release(ticker) {
        await db.update(s.priceBarTickers).set(NOT_HELD).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
      },
    },
  } satisfies PriceBarRepo

  return { priceBarRepo }
}
