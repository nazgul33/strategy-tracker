import { sql } from 'drizzle-orm'
import { mysqlTable, int, bigint, boolean, varchar, char, date, timestamp, mysqlEnum, index, uniqueIndex, primaryKey, check, foreignKey } from 'drizzle-orm/mysql-core'
import { brokerFills } from './schema-broker-orders'

export const vrRuns = mysqlTable('vr_runs', {
  runId: int('run_id').primaryKey(),
  g: int('g').notNull(),
  formula: mysqlEnum('formula', ['basic', 'skill']).notNull(),
  bandPpm: int('band_ppm').notNull(),
  spendLimitPpm: int('spend_limit_ppm').notNull(),
  cycleDepositCents: int('cycle_deposit_cents').notNull().default(0),
  initialVCents: int('initial_v_cents').notNull(),
})

export const vrCycles = mysqlTable('vr_cycles', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  seq: int('seq').notNull(),
  scheduledStart: date('scheduled_start', { mode: 'string' }).notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  vCents: bigint('v_cents', { mode: 'number' }).notNull(),
  bandMinCents: bigint('band_min_cents', { mode: 'number' }).notNull(),
  bandMaxCents: bigint('band_max_cents', { mode: 'number' }).notNull(),
  openShares: int('open_shares').notNull(),
  openPoolCents: bigint('open_pool_cents', { mode: 'number' }).notNull(),
  buyBudgetCents: bigint('buy_budget_cents', { mode: 'number' }).notNull(),
  buyLot: int('buy_lot').notNull(),
  sellLot: int('sell_lot').notNull(),
  prevClose: bigint('prev_close', { mode: 'bigint' }),
  evalCents: bigint('eval_cents', { mode: 'number' }),
  poolBeforeCents: bigint('pool_before_cents', { mode: 'number' }),
  g: int('g').notNull(),
  formula: mysqlEnum('formula', ['basic', 'skill']).notNull(),
  depositCents: int('deposit_cents').notNull().default(0),
  vKept: boolean('v_kept').notNull().default(false),
  openFillId: int('open_fill_id').notNull().default(0),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runSeqUnique: uniqueIndex('vr_cycles_run_seq_unique').on(t.runId, t.seq),
}))

export const vrFills = mysqlTable('vr_fills', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  shares: int('shares').notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  fee: int('fee').notNull(),
  filledOn: date('filled_on', { mode: 'string' }).notNull(),
  source: mysqlEnum('source', ['manual', 'capture', 'broker']).notNull(),
  brokerFillId: int('broker_fill_id'),
  orderPrice: bigint('order_price', { mode: 'bigint' }),
  orderType: varchar('order_type', { length: 32 }),
  orderedShares: int('ordered_shares'),
  orderTime: char('order_time', { length: 8 }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runIdx: index('vr_fills_run_idx').on(t.runId),
  brokerFillUnique: uniqueIndex('vr_fills_broker_fill_unique').on(t.brokerFillId),
  brokerFillFk: foreignKey({ name: 'vr_fills_broker_fill_fk', columns: [t.brokerFillId], foreignColumns: [brokerFills.id] }),
}))

export const vrCashMoves = mysqlTable('vr_cash_moves', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  kind: mysqlEnum('kind', ['open', 'deposit', 'withdraw', 'adjust']).notNull(),
  amountCents: int('amount_cents').notNull(),
  movedOn: date('moved_on', { mode: 'string' }).notNull(),
  note: varchar('note', { length: 255 }),
  cycleId: int('cycle_id'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runIdx: index('vr_cash_moves_run_idx').on(t.runId),
}))

export const vrPendingFills = mysqlTable('vr_pending_fills', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  captureId: int('capture_id'),
  brokerFillId: int('broker_fill_id'),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  shares: int('shares').notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  fee: int('fee'),
  filledOn: date('filled_on', { mode: 'string' }).notNull(),
  dateRead: boolean('date_read').notNull(),
  dupPrice: bigint('dup_price', { mode: 'bigint' }),
  dupKind: varchar('dup_kind', { length: 12 }).$type<'booked' | 'waiting' | 'rejected' | 'twin' | 'near-day' | 'impossible'>(),
  dupOn: date('dup_on', { mode: 'string' }),
  dupShares: int('dup_shares'),
  dupOrderPrice: bigint('dup_order_price', { mode: 'bigint' }),
  orderPrice: bigint('order_price', { mode: 'bigint' }),
  orderType: varchar('order_type', { length: 32 }),
  orderedShares: int('ordered_shares'),
  orderTime: char('order_time', { length: 8 }),
  status: mysqlEnum('status', ['pending', 'confirmed', 'rejected']).notNull().default('pending'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runStatusIdx: index('vr_pending_fills_run_status_idx').on(t.runId, t.status),
  captureIdx: index('vr_pending_fills_capture_idx').on(t.captureId),
  brokerFillUnique: uniqueIndex('vr_pending_fills_broker_fill_unique').on(t.brokerFillId),
  brokerFillFk: foreignKey({ name: 'vr_pending_fills_broker_fill_fk', columns: [t.brokerFillId], foreignColumns: [brokerFills.id] }),
  oneSource: check('vr_pending_fills_one_source', sql`(capture_id IS NULL) <> (broker_fill_id IS NULL)`),
}))

export const vrCaptureShown = mysqlTable('vr_capture_shown', {
  id: int('id').primaryKey().autoincrement(),
  captureId: int('capture_id').notNull(),
  runId: int('run_id').notNull(),
  filledOn: date('filled_on', { mode: 'string' }).notNull(),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  fillId: int('fill_id'),
  pendingId: int('pending_id'),
  updates: boolean('updates').notNull().default(false),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runDaySideIdx: index('vr_capture_shown_run_day_side_idx').on(t.runId, t.filledOn, t.side),
  captureIdx: index('vr_capture_shown_capture_idx').on(t.captureId),
}))

export const vrDayNotices = mysqlTable('vr_day_notices', {
  runId: int('run_id').notNull(),
  day: date('day', { mode: 'string' }).notNull(),
  kind: varchar('kind', { length: 24 }).$type<'vr-held' | 'vr-split-held' | 'vr-cycle'>().notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.runId, t.day, t.kind] }),
}))

export const vrIdempotencyKeys = mysqlTable('vr_idempotency_keys', {
  runId: int('run_id').notNull(),
  idemKey: varchar('idem_key', { length: 64 }).notNull(),
  route: varchar('route', { length: 8 }).$type<'fill' | 'cash'>().notNull(),
  bodyHash: char('body_hash', { length: 64 }).notNull(),
  entityId: int('entity_id').notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.runId, t.idemKey] }),
  createdIdx: index('vr_idempotency_keys_created_idx').on(t.createdAt),
}))
