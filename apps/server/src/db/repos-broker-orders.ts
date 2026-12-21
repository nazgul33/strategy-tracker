import { and, asc, eq, inArray, isNull, or, lte, gte, sql, type SQL } from 'drizzle-orm'
import type { MySqlColumn } from 'drizzle-orm/mysql-core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type { BrokerFillRepo, BrokerFillRow, BrokerOrderPatch, BrokerOrderRepo, BrokerOrderRow, NewBrokerOrder } from '../domain/broker/repo-types'

const o = s.brokerOrders
const f = s.brokerFills
// An instant is read as epoch milliseconds by the database, so that the connection's time zone does not matter.
const ms = (col: MySqlColumn) => sql<string | number | null>`unix_timestamp(${col}) * 1000`
const orNull = (v: string | number | null): number | null => (v === null ? null : Number(v))
const fromMs = (at: number) => sql`from_unixtime(${Math.floor(at / 1000)})` as unknown as string
const now = () => sql`now()` as unknown as string

const ORDER_COLUMNS = {
  id: o.id, accountId: o.accountId, runId: o.runId, kind: o.kind, parentId: o.parentId, strategy: o.strategy, tradeDate: o.tradeDate,
  planRef: o.planRef, origin: o.origin, ticker: o.ticker, orderExchange: o.orderExchange, side: o.side, type: o.type, price: o.price,
  shares: o.shares, status: o.status, filledShares: o.filledShares, brokerOrderNo: o.brokerOrderNo, brokerOrderDate: o.brokerOrderDate,
  originalOrderNo: o.originalOrderNo, startsOn: o.startsOn, endsOn: o.endsOn, route: o.route, refusalCode: o.refusalCode,
  refusalText: o.refusalText, fee: o.fee, feeShares: o.feeShares,
  placedAt: ms(o.placedAt), askedAt: ms(o.askedAt), answeredAt: ms(o.answeredAt), takenAt: ms(o.takenAt), finalAt: ms(o.finalAt),
  createdAt: ms(o.createdAt), updatedAt: ms(o.updatedAt),
}

export function getBrokerOrderRepos(db: DbOrTx) {
  const query = () => db.select(ORDER_COLUMNS).from(o)
  const toRow = (x: Awaited<ReturnType<typeof query>>[number]): BrokerOrderRow => ({
    ...x,
    placedAt: orNull(x.placedAt), askedAt: orNull(x.askedAt), answeredAt: orNull(x.answeredAt), takenAt: orNull(x.takenAt), finalAt: orNull(x.finalAt),
    createdAt: Number(x.createdAt), updatedAt: Number(x.updatedAt),
  })
  const rows = async (where: SQL | undefined) => (await query().where(where).orderBy(asc(o.id))).map(toRow)

  const brokerOrderRepo = {
    async byNumber(accountId, kind, date, no) {
      const [row] = await rows(and(eq(o.accountId, accountId), eq(o.kind, kind), eq(o.brokerOrderDate, date), eq(o.brokerOrderNo, no)))
      return row ?? null
    },
    async byNumberOnDates(accountId, no, dates) {
      if (dates.length === 0) return []
      return rows(and(eq(o.accountId, accountId), eq(o.kind, 'order'), eq(o.brokerOrderNo, no), inArray(o.brokerOrderDate, [...dates])))
    },
    async insert(n: NewBrokerOrder) {
      const { placedAt, ...rest } = n
      const [res] = await db.insert(o).values({ ...rest, placedAt: placedAt === null ? null : fromMs(placedAt) })
      return res.insertId
    },
    async update(id, patch: BrokerOrderPatch) {
      const { final, ...fields } = patch
      const set: Partial<typeof o.$inferInsert> = { ...fields, updatedAt: now() }
      if (final === true) set.finalAt = sql`coalesce(${o.finalAt}, now())` as unknown as string
      await db.update(o).set(set).where(eq(o.id, id))
    },
    async notFinal(accountId) {
      return rows(and(eq(o.accountId, accountId), isNull(o.finalAt)))
    },
    async finalUntaken(accountId) {
      return rows(and(eq(o.accountId, accountId), eq(o.kind, 'order'), sql`${o.finalAt} is not null`, isNull(o.takenAt)))
    },
    async markTaken(id) {
      const [res] = await db.update(o).set({ takenAt: now() }).where(and(eq(o.id, id), isNull(o.takenAt)))
      return res.affectedRows > 0
    },
    async setRoute(id, route, runId) {
      const set: Partial<typeof o.$inferInsert> = { route, runId, updatedAt: now() }
      if (route === 'asked') set.askedAt = sql`coalesce(${o.askedAt}, now())` as unknown as string
      await db.update(o).set(set).where(eq(o.id, id))
    },
    async answer(id, to) {
      const [res] = await db.update(o)
        .set({ route: to.route, runId: to.route === 'run' ? to.runId : null, answeredAt: now(), updatedAt: now() })
        .where(and(eq(o.id, id), eq(o.route, 'asked')))
      return res.affectedRows > 0
    },
    async get(id) {
      const [row] = await rows(eq(o.id, id))
      return row ?? null
    },
    async forRun(runId, tradeDate) {
      return rows(and(eq(o.runId, runId), or(eq(o.tradeDate, tradeDate), isNull(o.finalAt))))
    },
    async unroutedFor(accountId, ticker, tradeDate) {
      return rows(and(
        eq(o.accountId, accountId), eq(o.ticker, ticker), isNull(o.runId), or(eq(o.route, 'wait'), eq(o.route, 'none')),
        or(eq(o.tradeDate, tradeDate), isNull(o.finalAt)),
      ))
    },
    async asksFor(accountId, ticker) {
      return rows(and(eq(o.accountId, accountId), eq(o.ticker, ticker), eq(o.route, 'asked')))
    },
    async liveReservations(accountId, day) {
      return rows(and(
        eq(o.accountId, accountId), eq(o.kind, 'reservation'), isNull(o.finalAt),
        or(isNull(o.startsOn), lte(o.startsOn, day)), or(isNull(o.endsOn), gte(o.endsOn, day)),
      ))
    },
  } satisfies BrokerOrderRepo

  const fillRows = async (orderId: number): Promise<BrokerFillRow[]> => {
    const found = await db.select({ id: f.id, brokerOrderId: f.brokerOrderId, execNo: f.execNo, shares: f.shares, price: f.price, fee: f.fee, filledAt: ms(f.filledAt) })
      .from(f).where(eq(f.brokerOrderId, orderId)).orderBy(sql`char_length(${f.execNo})`, asc(f.execNo))
    return found.map((r) => ({ ...r, filledAt: Number(r.filledAt) }))
  }

  const brokerFillRepo = {
    async putMany(orderId, input) {
      for (const r of input) {
        await db.insert(f).values({ brokerOrderId: orderId, execNo: r.execNo, shares: r.shares, price: r.price, fee: r.fee, filledAt: fromMs(r.filledAt) })
          .onDuplicateKeyUpdate({ set: { execNo: sql`${f.execNo}` } })
      }
      return fillRows(orderId)
    },
    forOrder: fillRows,
  } satisfies BrokerFillRepo

  return { brokerOrderRepo, brokerFillRepo }
}
