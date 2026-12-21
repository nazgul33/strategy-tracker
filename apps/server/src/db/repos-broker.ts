import { and, asc, eq, getTableColumns, isNull, sql } from 'drizzle-orm'
import type { MySqlColumn } from 'drizzle-orm/mysql-core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type {
  AccountSettings, BrokerAccountPatch, BrokerAccountRepo, BrokerAccountRow, BrokerSymbolRepo,
} from '../domain/broker/repo-types'

const a = s.brokerAccounts
const y = s.brokerSymbols
// An instant is read as epoch milliseconds by the database, so that the connection's time zone does not matter.
const ms = (col: MySqlColumn) => sql<string | number | null>`unix_timestamp(${col}) * 1000`
const orNull = (v: string | number | null): number | null => (v === null ? null : Number(v))
const fromMs = (at: number) => sql`from_unixtime(${Math.floor(at / 1000)})`

// The token is read only through `getToken`, and `live_nickname` is the database's own copy of the nickname.
const { tokenEnc: _token, liveNickname: _live, retiredAt: _retired, ...PLAIN } = getTableColumns(a)
const COLUMNS = {
  ...PLAIN,
  tokenExpiresAt: ms(a.tokenExpiresAt), lastCheckAt: ms(a.lastCheckAt), createdAt: ms(a.createdAt), updatedAt: ms(a.updatedAt),
}

export function getBrokerRepos(db: DbOrTx) {
  const query = () => db.select(COLUMNS).from(a)
  const toRow = (x: Awaited<ReturnType<typeof query>>[number]): BrokerAccountRow => ({
    id: x.id, nickname: x.nickname, platform: x.platform, accountLast4: x.accountLast4, secretsEnc: x.secretsEnc,
    settings: JSON.parse(x.settingsJson) as AccountSettings,
    lastCheck: x.lastCheckJson === null ? null : JSON.parse(x.lastCheckJson),
    lastCheckAt: orNull(x.lastCheckAt), createdAt: Number(x.createdAt), updatedAt: Number(x.updatedAt),
  })

  const brokerAccountRepo = {
    async list() {
      return (await query().where(isNull(a.retiredAt)).orderBy(asc(a.id))).map(toRow)
    },
    async get(id) {
      const [row] = await query().where(and(eq(a.id, id), isNull(a.retiredAt)))
      return row ? toRow(row) : null
    },
    async insert(row) {
      const [res] = await db.insert(a).values({
        nickname: row.nickname, platform: row.platform, accountLast4: row.accountLast4, secretsEnc: row.secretsEnc,
        settingsJson: JSON.stringify(row.settings),
      })
      return res.insertId
    },
    async update(id, patch: BrokerAccountPatch) {
      const set: Partial<typeof a.$inferInsert> = { updatedAt: sql`now()` as unknown as string }
      if (patch.nickname !== undefined) set.nickname = patch.nickname
      if (patch.accountLast4 !== undefined) set.accountLast4 = patch.accountLast4
      if (patch.secretsEnc !== undefined) set.secretsEnc = patch.secretsEnc
      if (patch.settings !== undefined) set.settingsJson = JSON.stringify(patch.settings)
      if (patch.clearToken === true) { set.tokenEnc = null; set.tokenExpiresAt = null }
      if (patch.clearCheck === true) { set.lastCheckJson = null; set.lastCheckAt = null }
      const [res] = await db.update(a).set(set).where(eq(a.id, id))
      return res.affectedRows > 0
    },
    async remove(id) {
      const [res] = await db.delete(a).where(eq(a.id, id))
      return res.affectedRows > 0
    },
    async getToken(id) {
      const [row] = await db.select({ tokenEnc: a.tokenEnc, expiresAt: ms(a.tokenExpiresAt) }).from(a).where(eq(a.id, id))
      if (!row || row.tokenEnc === null || row.expiresAt === null) return null
      return { tokenEnc: row.tokenEnc, expiresAt: Number(row.expiresAt) }
    },
    async putToken(id, tokenEnc, expiresAt) {
      await db.update(a).set({ tokenEnc, tokenExpiresAt: fromMs(expiresAt) as unknown as string }).where(eq(a.id, id))
    },
    async clearToken(id) {
      await db.update(a).set({ tokenEnc: null, tokenExpiresAt: null }).where(eq(a.id, id))
    },
    async putCheck(id, check) {
      const [res] = await db.update(a).set({ lastCheckJson: JSON.stringify(check), lastCheckAt: sql`now()` as unknown as string }).where(eq(a.id, id))
      if (res.affectedRows === 0) return null
      const [row] = await db.select({ at: ms(a.lastCheckAt) }).from(a).where(eq(a.id, id))
      return row === undefined ? null : orNull(row.at)
    },
    async retire(id) {
      const [res] = await db.update(a).set({
        retiredAt: sql`now()` as unknown as string, secretsEnc: '', settingsJson: JSON.stringify({ fields: {}, secretKeys: [] } satisfies AccountSettings),
        tokenEnc: null, tokenExpiresAt: null, lastCheckJson: null, lastCheckAt: null, updatedAt: sql`now()` as unknown as string,
      }).where(and(eq(a.id, id), isNull(a.retiredAt)))
      return res.affectedRows > 0
    },
    async labelOf(id) {
      const [row] = await db.select({ nickname: a.nickname, platform: a.platform, accountLast4: a.accountLast4, retiredAt: a.retiredAt }).from(a).where(eq(a.id, id))
      return row ? { nickname: row.nickname, platform: row.platform, accountLast4: row.accountLast4, retired: row.retiredAt !== null } : null
    },
  } satisfies BrokerAccountRepo

  const brokerSymbolRepo = {
    async get(platform, ticker) {
      const [row] = await db.select({ orderExchange: y.orderExchange, priceExchange: y.priceExchange, resolvedAt: ms(y.resolvedAt) })
        .from(y).where(and(eq(y.platform, platform), eq(y.ticker, ticker)))
      return row ? { orderExchange: row.orderExchange, priceExchange: row.priceExchange, resolvedAt: Number(row.resolvedAt) } : null
    },
    async put(platform, ref) {
      await db.insert(y).values({ platform, ticker: ref.ticker, orderExchange: ref.orderExchange, priceExchange: ref.priceExchange })
        .onDuplicateKeyUpdate({ set: { orderExchange: ref.orderExchange, priceExchange: ref.priceExchange, resolvedAt: sql`now()` } })
    },
  } satisfies BrokerSymbolRepo

  return { brokerAccountRepo, brokerSymbolRepo }
}
