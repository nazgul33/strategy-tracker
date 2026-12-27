import { eq, sql } from 'drizzle-orm'
import type { MySqlColumn } from 'drizzle-orm/mysql-core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type { BrokerReadRepo, ReadFailure } from '../domain/broker/repo-types'

const r = s.brokerAccountReads
const ms = (col: MySqlColumn) => sql<string | number | null>`unix_timestamp(${col}) * 1000`
const orNull = (v: string | number | null): number | null => (v === null ? null : Number(v))
const fromMs = (at: number | null) => (at === null ? null : sql`from_unixtime(${Math.floor(at / 1000)})` as unknown as string)

export function getBrokerReadRepos(db: DbOrTx) {
  const brokerReadRepo = {
    async get(accountId) {
      const [row] = await db.select({
        lastReadAt: ms(r.lastReadAt), lastTriedAt: ms(r.lastTriedAt), failedAt: ms(r.failedAt), failures: r.failures, failure: r.failure, toldAt: ms(r.toldAt), toldFailure: r.toldFailure,
      }).from(r).where(eq(r.accountId, accountId))
      if (!row) return null
      return {
        lastReadAt: orNull(row.lastReadAt), lastTriedAt: orNull(row.lastTriedAt), failedAt: orNull(row.failedAt), failures: row.failures, failure: row.failure as ReadFailure | null,
        toldAt: orNull(row.toldAt), toldFailure: row.toldFailure as ReadFailure | null,
      }
    },
    async put(accountId, state) {
      const set = {
        lastReadAt: fromMs(state.lastReadAt), lastTriedAt: fromMs(state.lastTriedAt), failedAt: fromMs(state.failedAt), failures: state.failures, failure: state.failure,
        toldAt: fromMs(state.toldAt), toldFailure: state.toldFailure,
      }
      await db.insert(r).values({ accountId, ...set }).onDuplicateKeyUpdate({ set })
    },
  } satisfies BrokerReadRepo

  return { brokerReadRepo }
}
