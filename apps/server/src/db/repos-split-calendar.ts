import { and, asc, eq, getTableColumns, gte, inArray, sql } from 'drizzle-orm'
import type { MySqlColumn } from 'drizzle-orm/mysql-core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import { normTicker } from './repos-bars'
import type { SplitCalendarRepo, SplitCalendarRow } from '../domain/repo-types'

// The list has a few hundred rows at most; they are written this many to a statement.
const CHUNK = 500

const t = s.splitCalendar
// An instant is read as epoch milliseconds by the database, so that the connection's time zone does not matter.
const ms = (col: MySqlColumn) => sql<string | number | null>`unix_timestamp(${col}) * 1000`
const orNull = (v: string | number | null): number | null => (v === null ? null : Number(v))
const COLUMNS = {
  ...getTableColumns(t),
  firstSeenAt: ms(t.firstSeenAt), lastSeenAt: ms(t.lastSeenAt), dismissedAt: ms(t.dismissedAt), acknowledgedAt: ms(t.acknowledgedAt),
  announcedAt: ms(t.announcedAt), goneToldAt: ms(t.goneToldAt), askedAt: ms(t.askedAt),
}
const MARKS = { announced: 'announcedAt', goneTold: 'goneToldAt', asked: 'askedAt' } as const

export function getSplitCalendarRepos(db: DbOrTx) {
  const query = () => db.select(COLUMNS).from(t)
  const toRow = (x: Awaited<ReturnType<typeof query>>[number]): SplitCalendarRow => ({
    ...x,
    firstSeenAt: Number(x.firstSeenAt), lastSeenAt: Number(x.lastSeenAt),
    dismissedAt: orNull(x.dismissedAt), acknowledgedAt: orNull(x.acknowledgedAt),
    announcedAt: orNull(x.announcedAt), goneToldAt: orNull(x.goneToldAt), askedAt: orNull(x.askedAt),
  })
  const byDay = [asc(t.effectiveOn), asc(t.id)]

  const splitCalendarRepo = {
    async applyAnswer(source, from, answer) {
      if (answer.length === 0) return
      await db.transaction(async (tx) => {
        // the stored rows of the source from that day on are locked: what the answer lacks is counted against what is there now
        const stored = await tx.select({ id: t.id, ticker: t.ticker, effectiveOn: t.effectiveOn, missed: t.missed }).from(t)
          .where(and(eq(t.source, source), gte(t.effectiveOn, from))).for('update')
        const listed = new Set(answer.map((r) => `${normTicker(r.symbol)}|${r.effectiveOn}`))
        const lacking = stored.filter((r) => !listed.has(`${r.ticker}|${r.effectiveOn}`)).map((r) => r.id)
        // An entry back from gone (two misses or more) is a new announcement: the marks that it was announced, told gone and asked are cleared
        // before the upsert sets `missed` to 0. A statement of its own, because Drizzle emits an upsert's assignments in the table's
        // column order (`missed` first), so one upsert could not read the old `missed` for them.
        const back = stored.filter((r) => r.missed >= 2 && listed.has(`${r.ticker}|${r.effectiveOn}`)).map((r) => r.id)
        for (let i = 0; i < back.length; i += CHUNK) {
          await tx.update(t).set({ announcedAt: null, goneToldAt: null, askedAt: null }).where(inArray(t.id, back.slice(i, i + CHUNK)))
        }
        for (let i = 0; i < answer.length; i += CHUNK) {
          await tx.insert(t).values(answer.slice(i, i + CHUNK).map((r) => ({
            ticker: normTicker(r.symbol), effectiveOn: r.effectiveOn, numerator: r.numerator, denominator: r.denominator, ratioText: r.ratioText, source,
          }))).onDuplicateKeyUpdate({
            set: {
              numerator: sql`values(${t.numerator})`, denominator: sql`values(${t.denominator})`, ratioText: sql`values(${t.ratioText})`,
              lastSeenAt: sql`now()`, missed: 0,
            },
          })
        }
        for (let i = 0; i < lacking.length; i += CHUNK) {
          await tx.update(t).set({ missed: sql`${t.missed} + 1` }).where(inArray(t.id, lacking.slice(i, i + CHUNK)))
        }
      })
    },
    async listedKeys(source, from) {
      return db.select({ ticker: t.ticker, effectiveOn: t.effectiveOn }).from(t).where(and(eq(t.source, source), gte(t.effectiveOn, from), eq(t.missed, 0)))
    },
    async isEmpty() {
      const [row] = await db.select({ id: t.id }).from(t).limit(1)
      return row === undefined
    },
    async get(id) {
      const [row] = await query().where(eq(t.id, id))
      return row ? toRow(row) : null
    },
    async listForTicker(ticker) {
      return (await query().where(eq(t.ticker, normTicker(ticker))).orderBy(...byDay)).map(toRow)
    },
    async listForTickers(tickers, from) {
      if (tickers.length === 0) return []
      return (await query().where(and(inArray(t.ticker, tickers.map(normTicker)), gte(t.effectiveOn, from))).orderBy(...byDay)).map(toRow)
    },
    async dismiss(id) {
      await db.update(t).set({ dismissedAt: sql`now()` }).where(eq(t.id, id))
    },
    async restore(id) {
      await db.update(t).set({ dismissedAt: null, askedAt: null }).where(eq(t.id, id))
    },
    async watch(id, askAfter) {
      await db.update(t).set({ askAfter, askedAt: null }).where(eq(t.id, id))
    },
    async acknowledge(id) {
      await db.update(t).set({ acknowledgedAt: sql`now()` }).where(eq(t.id, id))
    },
    async mark(id, what) {
      await db.update(t).set({ [MARKS[what]]: sql`now()` }).where(eq(t.id, id))
    },
  } satisfies SplitCalendarRepo

  return { splitCalendarRepo }
}
