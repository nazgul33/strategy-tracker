import { and, asc, eq, inArray, max, sql } from 'drizzle-orm'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import * as s from './schema'
import type { Db, DbOrTx } from './db-type'
import { deadlockBackoffMs, isDeadlock, normTicker } from './repos-bars'
import type { PriceBarRepo, PriceBarStatusRow } from '../domain/repo-types'

// A backfill is about 12,000 rows; they are written this many to a statement.
const BAR_CHUNK = 500

export function splitsKey(rows: readonly { effectiveOn: string; numerator: number; denominator: number; source: 'provider' | 'owner' }[]): string {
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

export function getPriceBarRepos(
  db: Db,
  opts: { sleep?: (ms: number) => Promise<void>; random?: () => number } = {},
) {
  const sleep = opts.sleep ?? Bun.sleep
  const random = opts.random ?? Math.random
  const inSize = (ticker: string, size: BarSize) => and(eq(s.priceBars.ticker, ticker), eq(s.priceBars.barSize, size))

  const priceBarRepo = {
    async store(ticker, size, bars, today, expectSplits) {
      const t = normTicker(ticker)
      for (let attempt = 1; ; attempt++) {
        try {
          return await db.transaction(async (tx) => {
            // The locking read of the ticker's split rows (MariaDB has no FOR SHARE) is what makes the comparison hold until the
            // commit: a split being recorded either has committed (this read waits for it and sees it) or waits for this commit,
            // and its adjustment then covers the rows written here. With no row, the lock is a gap lock, which still stops the insert.
            // The guard relies on those gap locks, so on the REPEATABLE READ isolation level the app runs at (READ COMMITTED takes none).
            const splits = await tx.select({ effectiveOn: s.priceSplits.effectiveOn, numerator: s.priceSplits.numerator, denominator: s.priceSplits.denominator, source: s.priceSplits.source })
              .from(s.priceSplits).where(eq(s.priceSplits.ticker, t)).orderBy(asc(s.priceSplits.effectiveOn)).for('update')
            if (splitsKey(splits) !== expectSplits) return 'splits-changed' as const
            await writeBars(tx, t, size, bars, today)
            return 'stored' as const
          })
        } catch (e) {
          // a split being recorded and a store of the same ticker can lock each other once; the one rolled back tries again
          if (!isDeadlock(e) || attempt >= 5) throw e
          await sleep(deadlockBackoffMs(attempt, random))
        }
      }
    },
    async providerSplitsKey(ticker) {
      return splitsKey(await db.select().from(s.priceSplits).where(eq(s.priceSplits.ticker, normTicker(ticker))).orderBy(asc(s.priceSplits.effectiveOn)))
    },
    async closesOn(ticker, size, startAts) {
      if (!startAts.length) return new Map()
      const rows = await db.select({ startAt: s.priceBars.startAt, close: s.priceBars.close }).from(s.priceBars)
        .where(and(inSize(normTicker(ticker), size), inArray(s.priceBars.startAt, [...startAts]))).orderBy(asc(s.priceBars.startAt))
      return new Map(rows.map((r) => [r.startAt, r.close]))
    },
    async newestStart(ticker, size) {
      const [row] = await db.select({ newest: max(s.priceBars.startAt) }).from(s.priceBars).where(inSize(normTicker(ticker), size))
      return row?.newest ?? null
    },
    async status(): Promise<PriceBarStatusRow[]> {
      const tickers = await db.select().from(s.priceBarTickers).orderBy(asc(s.priceBarTickers.ticker))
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
        }).from(s.priceBarTickers).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
        if (!row) return null
        const at30 = row.at30 === null ? null : Number(row.at30)
        return { backfilled30m: at30 !== null, backfilled1h: row.at1h !== null, backfilled30mAt: at30, held: row.heldAt !== null }
      },
      async hold(ticker) {
        // an existing row keeps the time of its first hold and its source; no row is made with the source run
        await db.insert(s.priceBarTickers).values({ ticker: normTicker(ticker), source: 'run', heldAt: sql`now()` })
          .onDuplicateKeyUpdate({ set: { heldAt: sql`coalesce(${s.priceBarTickers.heldAt}, now())` } })
      },
      async release(ticker) {
        await db.update(s.priceBarTickers).set({ heldAt: null }).where(eq(s.priceBarTickers.ticker, normTicker(ticker)))
      },
    },
  } satisfies PriceBarRepo

  return { priceBarRepo }
}
