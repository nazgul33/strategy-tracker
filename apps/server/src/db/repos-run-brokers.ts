import { and, asc, eq, ne, isNull, sql } from 'drizzle-orm'
import type { MySqlColumn } from 'drizzle-orm/mysql-core'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type { AccountRun, RunBrokerRepo } from '../domain/broker/repo-types'

const rb = s.runBrokers
const ms = (col: MySqlColumn) => sql<string | number>`unix_timestamp(${col}) * 1000`

export function getRunBrokerRepos(db: DbOrTx) {
  const runBrokerRepo = {
    async get(runId) {
      const [row] = await db.select({ runId: rb.runId, accountId: rb.accountId, level: rb.level, createdAt: ms(rb.createdAt) }).from(rb).where(eq(rb.runId, runId))
      return row ? { ...row, createdAt: Number(row.createdAt) } : null
    },
    async runsOnAccount(accountId): Promise<AccountRun[]> {
      const rows = await db.select({
        runId: rb.runId, name: s.strategyRuns.name, ticker: s.strategyRuns.ticker, strategyKey: s.strategyRuns.strategyKey,
        status: s.strategyRuns.status, level: rb.level, createdAt: ms(rb.createdAt),
      }).from(rb).innerJoin(s.strategyRuns, eq(s.strategyRuns.id, rb.runId)).where(eq(rb.accountId, accountId)).orderBy(asc(rb.runId))
      return rows.map((r) => ({ ...r, createdAt: Number(r.createdAt) }))
    },
    async accountRuns() {
      const rows = await db.select({ runId: rb.runId, platform: s.brokerAccounts.platform })
        .from(rb).innerJoin(s.brokerAccounts, eq(s.brokerAccounts.id, rb.accountId))
      return new Map(rows.map((r) => [r.runId, r.platform]))
    },
    async liveAccountIds() {
      const rows = await db.selectDistinct({ accountId: rb.accountId }).from(rb)
        .innerJoin(s.strategyRuns, eq(s.strategyRuns.id, rb.runId))
        .innerJoin(s.brokerAccounts, eq(s.brokerAccounts.id, rb.accountId))
        .where(and(ne(s.strategyRuns.status, 'closed'), isNull(s.brokerAccounts.retiredAt)))
        .orderBy(asc(rb.accountId))
      return rows.map((r) => r.accountId)
    },
    async accountHasRecords(accountId) {
      const [run] = await db.select({ id: rb.runId }).from(rb).where(eq(rb.accountId, accountId)).limit(1)
      if (run !== undefined) return true
      const [order] = await db.select({ id: s.brokerOrders.id }).from(s.brokerOrders).where(eq(s.brokerOrders.accountId, accountId)).limit(1)
      return order !== undefined
    },
  } satisfies RunBrokerRepo

  return { runBrokerRepo }
}
