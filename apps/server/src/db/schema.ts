import { sql } from 'drizzle-orm'
import { mysqlTable, bigint, char, boolean, int, varchar, text, longtext, date, timestamp, json, mysqlEnum, primaryKey, index, check, foreignKey, customType } from 'drizzle-orm/mysql-core'
import { brokerFills } from './schema-broker-orders'
import type { RunPauseCause } from '../domain/run-split-types'

// drizzle-orm/mysql-core has no blob helper; LONGBLOB needs a custom type.
const longblob = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'longblob' })

export const strategyRuns = mysqlTable('strategy_runs', {
  id: int('id').primaryKey().autoincrement(),
  strategyKey: varchar('strategy_key', { length: 64 }).notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  name: varchar('name', { length: 128 }).notNull().unique(),
  costPpm: int('cost_ppm').notNull(),
  status: mysqlEnum('status', ['active', 'paused', 'closed']).notNull().default('active'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  // Why the app paused the run; null on a paused run: the owner paused it.
  pauseCause: varchar('pause_cause', { length: 16 }).$type<RunPauseCause>(),
  // The New York day of the last daily line about the pause.
  pauseLineOn: date('pause_line_on', { mode: 'string' }),
})

export const mrRuns = mysqlTable('mr_runs', {
  runId: int('run_id').primaryKey(),
  poolCents: int('pool_cents').notNull(),
  buyGapPpm: int('buy_gap_ppm').notNull().default(0),
  sellGapPpm: int('sell_gap_ppm').notNull().default(0),
  cutLossPpm: int('cut_loss_ppm').notNull().default(0),
  stateJson: text('state_json').notNull(),
})

export const mrPoolEdits = mysqlTable('mr_pool_edits', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  poolCents: int('pool_cents').notNull(),
  editedAt: timestamp('edited_at', { mode: 'string' }).notNull().defaultNow(),
})

export const mrBuckets = mysqlTable('mr_buckets', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  idx: int('idx').notNull(),
  state: varchar('state', { length: 16 }).notNull(),
  shares: int('shares').notNull().default(0),
  buyPriceMyriadths: bigint('buy_price_myriadths', { mode: 'bigint' }),
  buyFeeCents: int('buy_fee_cents').notNull().default(0),
  filledOn: date('filled_on', { mode: 'string' }),
})

export const mrOrders = mysqlTable('mr_orders', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  kind: mysqlEnum('kind', ['buy_loc', 'sell_loc', 'market_sell', 'stop_sell']).notNull(),
  bucketIdx: int('bucket_idx').notNull(),
  limitPrice: bigint('limit_price', { mode: 'bigint' }).notNull(),
  shares: int('shares').notNull(),
  status: mysqlEnum('status', ['open', 'filled', 'stale', 'cancelled']).notNull().default('open'),
  skipReason: text('skip_reason'),
  cancelReason: varchar('cancel_reason', { length: 32 }),
  reportedAt: timestamp('reported_at', { mode: 'string' }),
}, (t) => ({
  runTradeDateIdx: index('mr_orders_run_trade_date_idx').on(t.runId, t.tradeDate),
  tradeDateIdx: index('mr_orders_trade_date_idx').on(t.tradeDate),
}))

export const captures = mysqlTable('captures', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  chatId: varchar('chat_id', { length: 64 }),
  imageHash: varchar('image_hash', { length: 128 }).notNull(),
  status: mysqlEnum('status', ['pending', 'parsed', 'unparseable', 'duplicate', 'confirmed']).notNull().default('pending'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  // The vision call that produced it (null before calls were recorded), whether bands were applied to the stored image, and when it was marked as a test sample.
  visionCallId: int('vision_call_id'),
  masked: boolean('masked').notNull().default(false),
  sampleMarkedAt: timestamp('sample_marked_at', { mode: 'string' }),
}, (t) => ({
  runHashUnique: uniqueIndex('captures_run_hash_unique').on(t.runId, t.imageHash),
}))

export const mrPendingFills = mysqlTable('mr_pending_fills', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  captureId: int('capture_id'),
  // The broker row this pending fill was read from; null for a screenshot or a plain row (a row never holds both).
  brokerFillId: int('broker_fill_id'),
  bucketIdx: int('bucket_idx'),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  shares: int('shares').notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  fee: int('fee'),
  filledOn: date('filled_on', { mode: 'string' }).notNull(),
  status: mysqlEnum('status', ['pending', 'confirmed', 'rejected']).notNull().default('pending'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  brokerFillUnique: uniqueIndex('mr_pending_fills_broker_fill_unique').on(t.brokerFillId),
  brokerFillFk: foreignKey({ name: 'mr_pending_fills_broker_fill_fk', columns: [t.brokerFillId], foreignColumns: [brokerFills.id] }),
  oneSource: check('mr_pending_fills_one_source', sql`capture_id IS NULL OR broker_fill_id IS NULL`),
}))

// Screenshot bytes, 1:1 with captures; presence means the bytes exist.
export const captureImages = mysqlTable('capture_images', {
  captureId: int('capture_id').primaryKey(),
  mime: varchar('mime', { length: 32 }).notNull(),
  bytes: longblob('bytes').notNull(),
  byteLen: int('byte_len').notNull(),
  keep: boolean('keep').notNull().default(false),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
})

export const mrFillCorrections = mysqlTable('mr_fill_corrections', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  fillId: int('fill_id').notNull(),
  captureId: int('capture_id'),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  bookedShares: int('booked_shares').notNull(),
  bookedFilledOn: date('booked_filled_on', { mode: 'string' }).notNull(),
  bookedPrice: bigint('booked_price', { mode: 'bigint' }).notNull(),
  bookedFee: int('booked_fee').notNull(),
  proposedPrice: bigint('proposed_price', { mode: 'bigint' }).notNull(),
  proposedFee: int('proposed_fee'),
  // A grown order's new share count; null = keep the booked shares.
  proposedShares: int('proposed_shares'),
  status: mysqlEnum('status', ['open', 'applied', 'dismissed']).notNull().default('open'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  fillIdx: index('mr_fill_corrections_fill_idx').on(t.fillId),
}))

export const mrFills = mysqlTable('mr_fills', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  bucketIdx: int('bucket_idx').notNull(),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  shares: int('shares').notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  fee: int('fee').notNull(),
  filledOn: date('filled_on', { mode: 'string' }).notNull(),
  source: mysqlEnum('source', ['capture', 'manual', 'seed', 'broker']).notNull(),
  // The broker row a source 'broker' fill was booked from; null for every other fill.
  brokerFillId: int('broker_fill_id'),
  // What the screenshot said about the order this fill was booked with; null for a manual fill and a seed.
  orderType: varchar('order_type', { length: 16 }).$type<'target' | 'stop' | 'market' | 'unknown'>(),
  orderPrice: bigint('order_price', { mode: 'bigint' }),
  orderedShares: int('ordered_shares'),
  orderTime: char('order_time', { length: 8 }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  brokerFillUnique: uniqueIndex('mr_fills_broker_fill_unique').on(t.brokerFillId),
  brokerFillFk: foreignKey({ name: 'mr_fills_broker_fill_fk', columns: [t.brokerFillId], foreignColumns: [brokerFills.id] }),
}))

export const mrLedger = mysqlTable('mr_ledger', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  ts: timestamp('ts', { mode: 'string' }).notNull().defaultNow(),
  kind: varchar('kind', { length: 32 }).notNull(),
  amountCents: int('amount_cents').notNull(),
  ref: text('ref'),
})

export const notifications = mysqlTable('notifications', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id'),
  chatId: varchar('chat_id', { length: 64 }).notNull(),
  text: text('text').notNull(),
  sentAt: timestamp('sent_at', { mode: 'string' }).notNull().defaultNow(),
})

export const mrSimRuns = mysqlTable('mr_sim_runs', {
  id: int('id').primaryKey().autoincrement(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  fromDate: date('from_date', { mode: 'string' }).notNull(),
  toDate: date('to_date', { mode: 'string' }).notNull(),
  poolCents: int('pool_cents').notNull(),
  costPpm: int('cost_ppm').notNull(),
  buyGapPpm: int('buy_gap_ppm').notNull().default(0),
  sellGapPpm: int('sell_gap_ppm').notNull().default(0),
  cutLossPpm: int('cut_loss_ppm').notNull().default(0),
  paramsJson: text('params_json').notNull(),
  draft: boolean('draft').notNull().default(true),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  draftCreatedIdx: index('mr_sim_runs_draft_created_idx').on(t.draft, t.createdAt),
}))

export const mrSimDays = mysqlTable('mr_sim_days', {
  id: int('id').primaryKey().autoincrement(),
  simRunId: int('sim_run_id').notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  planJson: text('plan_json').notNull(),
  stateJson: text('state_json').notNull(),
  eventsJson: text('events_json').notNull(),
}, (t) => ({
  simRunTradeIdx: index('mr_sim_days_sim_run_trade_idx').on(t.simRunId, t.tradeDate),
}))

export const settings = mysqlTable('settings', {
  key: varchar('key', { length: 64 }).primaryKey(),
  value: text('value').notNull(),
})

// Yahoo daily bars keyed by (ticker, trade_date): same-day refetch overwrites
// the row instead of duplicating; the morning pipeline backfills the close.
// open/high/low are null on legacy close-only rows.
export const priceHistory = mysqlTable('price_history', {
  ticker: varchar('ticker', { length: 16 }).notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  open: bigint('open', { mode: 'bigint' }),
  high: bigint('high', { mode: 'bigint' }),
  low: bigint('low', { mode: 'bigint' }),
  close: bigint('close', { mode: 'bigint' }).notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.ticker, t.tradeDate] }),
}))

// Recorded splits of a ticker. price_history is adjusted for exactly the ones with source 'provider'.
export const priceSplits = mysqlTable('price_splits', {
  ticker: varchar('ticker', { length: 16 }).notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  numerator: int('numerator').notNull(),
  denominator: int('denominator').notNull(),
  source: mysqlEnum('source', ['provider', 'owner']).notNull(),
  recordedAt: timestamp('recorded_at', { mode: 'string' }).notNull().defaultNow(),
  // An owner's row the owner said is another split than a provider's near it.
  keptApart: boolean('kept_apart').notNull().default(false),
}, (t) => ({
  pk: primaryKey({ columns: [t.ticker, t.effectiveOn] }),
}))

// A provider's split the recorder has seen and not yet recorded; the row goes when the split is recorded.
export const priceSplitPending = mysqlTable('price_split_pending', {
  ticker: varchar('ticker', { length: 16 }).notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  numerator: int('numerator').notNull(),
  denominator: int('denominator').notNull(),
  quiet: boolean('quiet').notNull(),
  firstSeenAt: timestamp('first_seen_at', { mode: 'string' }).notNull().defaultNow(),
  lastTriedAt: timestamp('last_tried_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.ticker, t.effectiveOn] }),
}))

// Calendar-date ranges already fetched in full for a ticker; kept merged so a
// covered range never triggers a refetch.
export const barCoverage = mysqlTable('bar_coverage', {
  id: int('id').primaryKey().autoincrement(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  fromDate: date('from_date', { mode: 'string' }).notNull(),
  toDate: date('to_date', { mode: 'string' }).notNull(),
}, (t) => ({
  tickerIdx: index('bar_coverage_ticker_idx').on(t.ticker),
}))

// One parked Telegram screenshot: the image as base64 text, waiting to be asked about and answered.
export const captureChoices = mysqlTable('capture_choices', {
  id: int('id').primaryKey().autoincrement(),
  chatId: varchar('chat_id', { length: 64 }).notNull(),
  imageBase64: longtext('image_base64').notNull(),
  imageMime: varchar('image_mime', { length: 32 }).notNull(),
  messageId: int('message_id'),
  pinnedRunId: int('pinned_run_id'),
  readOn: date('read_on', { mode: 'string' }).notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  askedAt: timestamp('asked_at', { mode: 'string' }),
  answer: mysqlEnum('answer', ['mr', 'vr', 'ib', 'cancel', 'pinned']),
  answeredAt: timestamp('answered_at', { mode: 'string' }),
  // Whether a band was applied to the parked image when it arrived; null: it was parked unchecked (before masking existed), so its read masks it.
  masked: boolean('masked'),
  // The hash of the photo as it arrived (before it was masked): the one every record and capture of it carries. Null: parked before the hash was kept.
  imageHash: varchar('image_hash', { length: 128 }),
}, (t) => ({
  chatCreatedIdx: index('capture_choices_chat_created_idx').on(t.chatId, t.createdAt),
}))

export * from './schema-vr'
export * from './schema-ib'
export * from './schema-ib-sim'
export * from './schema-price-bars'
export * from './schema-split-calendar'
export * from './schema-run-splits'
export * from './schema-vision'

import { uniqueIndex } from 'drizzle-orm/mysql-core'
export * from './schema-broker'
export * from './schema-broker-orders'
