import { sql } from 'drizzle-orm'
import { mysqlTable, int, bigint, varchar, text, date, timestamp, mysqlEnum, index, uniqueIndex, check, foreignKey } from 'drizzle-orm/mysql-core'
import { strategyRuns } from './schema'
import { brokerAccounts } from './schema-broker'

// The account a run trades at, and how far the app may act for it. A run with no row here is an mPOP run.
export const runBrokers = mysqlTable('run_brokers', {
  runId: int('run_id').primaryKey(),
  accountId: int('account_id').notNull(),
  level: mysqlEnum('level', ['manual', 'semi', 'full']).notNull().default('manual'),
  haltedReason: varchar('halted_reason', { length: 32 }),
  haltedFrom: varchar('halted_from', { length: 32 }),
  haltedAt: timestamp('halted_at', { mode: 'string' }),
  haltDetailJson: text('halt_detail_json'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runFk: foreignKey({ name: 'run_brokers_run_fk', columns: [t.runId], foreignColumns: [strategyRuns.id] }),
  accountFk: foreignKey({ name: 'run_brokers_account_fk', columns: [t.accountId], foreignColumns: [brokerAccounts.id] }),
  accountIdx: index('run_brokers_account_idx').on(t.accountId),
}))

// One row per order or reservation a broker account has, whoever placed it: the owner, the app, or adopted from the broker.
export const brokerOrders = mysqlTable('broker_orders', {
  id: int('id').primaryKey().autoincrement(),
  accountId: int('account_id').notNull(),
  runId: int('run_id'),
  kind: mysqlEnum('kind', ['order', 'reservation']).notNull().default('order'),
  parentId: int('parent_id'),
  strategy: varchar('strategy', { length: 32 }),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  planRef: varchar('plan_ref', { length: 64 }),
  origin: mysqlEnum('origin', ['app', 'owner', 'adopted']).notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  orderExchange: varchar('order_exchange', { length: 8 }).notNull(),
  side: mysqlEnum('side', ['buy', 'sell']).notNull(),
  type: mysqlEnum('type', ['limit', 'market', 'loc', 'moc', 'loo', 'moo', 'other']).notNull(),
  price: bigint('price', { mode: 'bigint' }),
  shares: int('shares').notNull(),
  status: mysqlEnum('status', ['asked', 'sending', 'open', 'partly', 'filled', 'cancelling', 'cancelled', 'refused', 'expired', 'unknown']).notNull(),
  filledShares: int('filled_shares').notNull().default(0),
  brokerOrderNo: varchar('broker_order_no', { length: 24 }),
  brokerOrderDate: date('broker_order_date', { mode: 'string' }),
  originalOrderNo: varchar('original_order_no', { length: 24 }),
  startsOn: date('starts_on', { mode: 'string' }),
  endsOn: date('ends_on', { mode: 'string' }),
  placedAt: timestamp('placed_at', { mode: 'string' }),
  route: mysqlEnum('route', ['run', 'wait', 'asked', 'personal', 'none']).notNull().default('none'),
  askedAt: timestamp('asked_at', { mode: 'string' }),
  answeredAt: timestamp('answered_at', { mode: 'string' }),
  takenAt: timestamp('taken_at', { mode: 'string' }),
  finalAt: timestamp('final_at', { mode: 'string' }),
  refusalCode: varchar('refusal_code', { length: 24 }),
  refusalText: varchar('refusal_text', { length: 255 }),
  fee: bigint('fee', { mode: 'bigint' }),
  feeShares: int('fee_shares'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  accountFk: foreignKey({ name: 'broker_orders_account_fk', columns: [t.accountId], foreignColumns: [brokerAccounts.id] }),
  runFk: foreignKey({ name: 'broker_orders_run_fk', columns: [t.runId], foreignColumns: [strategyRuns.id] }),
  parentFk: foreignKey({ name: 'broker_orders_parent_fk', columns: [t.parentId], foreignColumns: [t.id] }),
  numberUnique: uniqueIndex('broker_orders_number_unique').on(t.accountId, t.kind, t.brokerOrderDate, t.brokerOrderNo),
  runIdx: index('broker_orders_run_idx').on(t.runId, t.tradeDate),
  priceKnown: check('broker_orders_price_known', sql`price IS NOT NULL OR type IN ('market', 'moc', 'moo', 'other')`),
}))

// One row per execution of an order. `fee` is in cents and is set on the order's first execution only.
export const brokerFills = mysqlTable('broker_fills', {
  id: int('id').primaryKey().autoincrement(),
  brokerOrderId: int('broker_order_id').notNull(),
  execNo: varchar('exec_no', { length: 24 }).notNull(),
  shares: int('shares').notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  fee: int('fee'),
  filledAt: timestamp('filled_at', { mode: 'string' }).notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  orderFk: foreignKey({ name: 'broker_fills_order_fk', columns: [t.brokerOrderId], foreignColumns: [brokerOrders.id] }),
  execUnique: uniqueIndex('broker_fills_exec_unique').on(t.brokerOrderId, t.execNo),
}))
