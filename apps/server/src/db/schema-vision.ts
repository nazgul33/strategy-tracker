import { mysqlTable, bigint, char, boolean, int, varchar, date, timestamp, json, mysqlEnum, index, uniqueIndex } from 'drizzle-orm/mysql-core'

// One row per call to the vision service: a screenshot read or a mask call, whatever its outcome.
export const visionCalls = mysqlTable('vision_calls', {
  id: int('id').primaryKey().autoincrement(),
  calledAt: timestamp('called_at', { mode: 'string' }).notNull().defaultNow(),
  source: mysqlEnum('source', ['telegram', 'web']).notNull(),
  purpose: mysqlEnum('purpose', ['read', 'mask']).notNull(),
  strategy: mysqlEnum('strategy', ['mr', 'ib', 'vr']),
  runId: int('run_id'),
  model: varchar('model', { length: 128 }).notNull(),
  // The first 12 hex characters of the SHA-256 of the prompt text sent; 'unknown' on a call moved from before calls were recorded.
  promptVersion: char('prompt_version', { length: 12 }).notNull(),
  outcome: mysqlEnum('outcome', ['ok', 'empty', 'unparseable', 'incompatible', 'http', 'timeout', 'not-configured']).notNull(),
  detail: varchar('detail', { length: 200 }),
  fills: int('fills').notNull(),
  // Rows the model returned that validation refused (`fills` counts the valid ones).
  invalid: int('invalid').notNull().default(0),
  ms: int('ms').notNull(),
  imageHash: varchar('image_hash', { length: 128 }).notNull(),
}, (t) => ({
  strategyCalledIdx: index('vision_calls_strategy_called_idx').on(t.strategy, t.calledAt),
}))

// One row per fill a read returned, in the order returned; null `filledOn` means no date was read.
export const captureReads = mysqlTable('capture_reads', {
  id: int('id').primaryKey().autoincrement(),
  visionCallId: int('vision_call_id').notNull(),
  captureId: int('capture_id'),
  position: int('position').notNull(),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  shares: int('shares').notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  fee: int('fee'),
  filledOn: date('filled_on', { mode: 'string' }),
  orderType: varchar('order_type', { length: 32 }),
  orderPrice: bigint('order_price', { mode: 'bigint' }),
  // A price or a 0 was read: tells a market order's 0 from "not read".
  orderPriceRead: boolean('order_price_read').notNull(),
  orderedShares: int('ordered_shares'),
  orderTime: char('order_time', { length: 8 }),
  disposition: mysqlEnum('disposition', ['row', 'duplicate', 'copy', 'conflict', 'set-aside', 'other-ticker', 'invalid']).notNull(),
  pendingStrategy: mysqlEnum('pending_strategy', ['mr', 'ib', 'vr']),
  pendingId: int('pending_id'),
  correctionId: int('correction_id'),
  cites: json('cites'),
  setAsideUntil: date('set_aside_until', { mode: 'string' }),
  sampleExpected: boolean('sample_expected').notNull().default(false),
  // A read rebuilt from a VR row's live columns (VR never stored its reads); left out of the accuracy summary.
  legacy: boolean('legacy').notNull().default(false),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  callIdx: index('capture_reads_call_idx').on(t.visionCallId),
  captureIdx: index('capture_reads_capture_idx').on(t.captureId),
  pendingUnique: uniqueIndex('capture_reads_pending_unique').on(t.pendingStrategy, t.pendingId),
}))

// One row per decision of a read; a row decided again adds a row and the latest wins.
export const visionReviews = mysqlTable('vision_reviews', {
  id: int('id').primaryKey().autoincrement(),
  readId: int('read_id').notNull(),
  captureId: int('capture_id'),
  runId: int('run_id').notNull(),
  outcome: mysqlEnum('outcome', ['confirmed', 'rejected']).notNull(),
  finalSide: varchar('final_side', { length: 8 }).$type<'buy' | 'sell'>(),
  finalShares: int('final_shares'),
  finalPrice: bigint('final_price', { mode: 'bigint' }),
  finalFilledOn: date('final_filled_on', { mode: 'string' }),
  finalFee: int('final_fee'),
  finalOrderPrice: bigint('final_order_price', { mode: 'bigint' }),
  feeOverridden: boolean('fee_overridden').notNull(),
  decidedAt: timestamp('decided_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  readIdx: index('vision_reviews_read_idx').on(t.readId),
  captureIdx: index('vision_reviews_capture_idx').on(t.captureId),
  runDecidedIdx: index('vision_reviews_run_decided_idx').on(t.runId, t.decidedAt),
}))
