import { mysqlTable, int, bigint, boolean, varchar, text, mediumtext, date, timestamp, mysqlEnum, index, uniqueIndex, primaryKey } from 'drizzle-orm/mysql-core'
import type { IbSplits } from '@st/strategies/infinite-buying'

export const ibRuns = mysqlTable('ib_runs', {
  runId: int('run_id').primaryKey(),
  splits: int('splits').$type<IbSplits>().notNull(),
  poolCents: int('pool_cents').notNull(),
  volatilityPpm: int('volatility_ppm').notNull(),
  takeProfitPpm: int('take_profit_ppm').notNull(),
  takeProfitType: mysqlEnum('take_profit_type', ['normal', 'loc']).notNull(),
  acceptancePpm: int('acceptance_ppm').notNull().default(300_000),
  firstBigPpm: int('first_big_ppm').notNull().default(100_000),
  midBigPpm: int('mid_big_ppm').notNull().default(150_000),
  ladderCoverPpm: int('ladder_cover_ppm').notNull().default(300_000),
  ladderMaxRows: int('ladder_max_rows').notNull().default(30),
  compounding: boolean('compounding').notNull().default(false),
  holdReason: mysqlEnum('hold_reason', ['split-suspected']),
  assumeFrom: date('assume_from', { mode: 'string' }),
  // The T above which reverse mode starts, in tenths, as the run's cycles open with it; null: N − 1 of the cycle's own N.
  reverseAboveTenths: int('reverse_above_tenths'),
  // Whether reverse mode also starts on the price trigger, as the run's cycles open with it.
  reverseOnPrice: boolean('reverse_on_price').notNull().default(false),
  // The New York date the run was closed, set once with the status; null for a run that is not closed.
  closedOn: date('closed_on', { mode: 'string' }),
})

export const ibCycles = mysqlTable('ib_cycles', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  seq: int('seq').notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  poolCents: int('pool_cents').notNull(),
  surplusCents: int('surplus_cents').notNull(),
  splits: int('splits').$type<IbSplits>().notNull(),
  volatilityPpm: int('volatility_ppm').notNull(),
  costPpm: int('cost_ppm').notNull(),
  openFillId: int('open_fill_id').notNull().default(0),
  // The value the cycle opened with, in tenths; null: N − 1 of the cycle's own N.
  reverseAboveTenths: int('reverse_above_tenths'),
  // Whether the price trigger was on when the cycle opened.
  reverseOnPrice: boolean('reverse_on_price').notNull().default(false),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runSeqUnique: uniqueIndex('ib_cycles_run_seq_unique').on(t.runId, t.seq),
}))

// A change of the reverse settings made inside a cycle, from `effective_on` on: the threshold (null is N − 1 again) and the price trigger. A later change of the cycle deletes the rows dated after it.
export const ibReverseChanges = mysqlTable('ib_reverse_changes', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  cycleId: int('cycle_id').notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  reverseAboveTenths: int('reverse_above_tenths'),
  reverseOnPrice: boolean('reverse_on_price').notNull().default(false),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  cycleDayUnique: uniqueIndex('ib_reverse_changes_cycle_day_unique').on(t.cycleId, t.effectiveOn),
  runIdx: index('ib_reverse_changes_run_idx').on(t.runId),
}))

export const ibHolds = mysqlTable('ib_holds', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  fromDate: date('from_date', { mode: 'string' }).notNull(),
  toDate: date('to_date', { mode: 'string' }),
  reason: mysqlEnum('reason', ['owner', 'split-suspected', 'no-data']).notNull(),
  // What raised a split hold: the trigger and the two prices compared (myriadths; null for a close that is missing). Null on every other hold.
  splitTrigger: mysqlEnum('split_trigger', ['closes', 'missing', 'premarket']),
  priceBefore: bigint('price_before', { mode: 'bigint' }),
  priceAfter: bigint('price_after', { mode: 'bigint' }),
}, (t) => ({
  runIdx: index('ib_holds_run_idx').on(t.runId),
}))

export const ibFills = mysqlTable('ib_fills', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  shares: int('shares').notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  fee: int('fee').notNull(),
  filledOn: date('filled_on', { mode: 'string' }).notNull(),
  source: mysqlEnum('source', ['manual', 'capture', 'assumed']).notNull(),
  orderKind: varchar('order_kind', { length: 16 }),
  orderPrice: bigint('order_price', { mode: 'bigint' }),
  dayPart: mysqlEnum('day_part', ['before-close', 'close', 'after-close']).notNull().default('close'),
  // The settle record that wrote the fill (`ib_settles.id`); null for a fill typed, confirmed or booked before the record existed.
  settleId: int('settle_id'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runIdx: index('ib_fills_run_idx').on(t.runId),
}))

export const ibCorrections = mysqlTable('ib_corrections', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  kind: mysqlEnum('kind', ['split', 'manual', 'none', 'cash']).notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  ratioNum: int('ratio_num'),
  ratioDen: int('ratio_den'),
  shares: int('shares'),
  avgPrice: bigint('avg_price', { mode: 'bigint' }),
  amountCents: int('amount_cents'),
  note: varchar('note', { length: 255 }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runIdx: index('ib_corrections_run_idx').on(t.runId),
}))

export const ibReferencePrices = mysqlTable('ib_reference_prices', {
  ticker: varchar('ticker', { length: 16 }).notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  source: mysqlEnum('source', ['premarket', 'last-close']).notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.ticker, t.tradeDate] }),
}))

export const ibDayLogs = mysqlTable('ib_day_logs', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  kind: mysqlEnum('kind', ['morning', 'resend', 'provisional', 'skipped', 'paused']).notNull(),
  // MEDIUMTEXT: the state lists every open assumed day with its sent orders, and the explanation has steps for each; TEXT ends at 64 KB.
  stateJson: mediumtext('state_json').notNull(),
  ordersJson: text('orders_json').notNull(),
  explainJson: mediumtext('explain_json').notNull(),
  engineVersion: int('engine_version').notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  // How an orders message reached the owner; null for a row that sends none and for every row before 0041 (read as delivered).
  delivery: mysqlEnum('delivery', ['pending', 'telegram', 'web', 'none']),
}, (t) => ({
  runDateIdx: index('ib_day_logs_run_date_idx').on(t.runId, t.tradeDate),
}))

export const ibPendingFills = mysqlTable('ib_pending_fills', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  captureId: int('capture_id').notNull(),
  side: varchar('side', { length: 8 }).$type<'buy' | 'sell'>().notNull(),
  shares: int('shares').notNull(),
  price: bigint('price', { mode: 'bigint' }).notNull(),
  fee: int('fee'),
  filledOn: date('filled_on', { mode: 'string' }).notNull(),
  dateRead: boolean('date_read').notNull(),
  dupPrice: bigint('dup_price', { mode: 'bigint' }),
  orderPrice: bigint('order_price', { mode: 'bigint' }),
  orderKind: varchar('order_kind', { length: 16 }),
  status: mysqlEnum('status', ['pending', 'confirmed', 'rejected']).notNull().default('pending'),
  // What the intake wrote, frozen at insert and never edited; null on a row that predates these columns.
  detectedSide: varchar('detected_side', { length: 8 }).$type<'buy' | 'sell'>(),
  detectedShares: int('detected_shares'),
  detectedPrice: bigint('detected_price', { mode: 'bigint' }),
  detectedFee: int('detected_fee'),
  detectedFilledOn: date('detected_filled_on', { mode: 'string' }),
  detectedAt: timestamp('detected_at', { mode: 'string' }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runStatusIdx: index('ib_pending_fills_run_status_idx').on(t.runId, t.status),
  captureIdx: index('ib_pending_fills_capture_idx').on(t.captureId),
}))

// One frozen read-versus-booked record per decided fill, written with the decision. It is removed with its screenshot unless the screenshot is kept.
export const ibVisionReviews = mysqlTable('ib_vision_reviews', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  captureId: int('capture_id').notNull(),
  pendingFillId: int('pending_fill_id').notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  outcome: mysqlEnum('outcome', ['confirmed', 'rejected']).notNull(),
  detectedSide: varchar('detected_side', { length: 8 }).$type<'buy' | 'sell'>(),
  detectedShares: int('detected_shares'),
  detectedPrice: bigint('detected_price', { mode: 'bigint' }),
  detectedFilledOn: date('detected_filled_on', { mode: 'string' }),
  detectedFee: int('detected_fee'),
  finalSide: varchar('final_side', { length: 8 }).$type<'buy' | 'sell'>(),
  finalShares: int('final_shares'),
  finalPrice: bigint('final_price', { mode: 'bigint' }),
  finalFilledOn: date('final_filled_on', { mode: 'string' }),
  finalFee: int('final_fee'),
  edited: boolean('edited').notNull(),
  feeOverridden: boolean('fee_overridden').notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pendingFillUnique: uniqueIndex('ib_vision_reviews_pending_fill_unique').on(t.pendingFillId),
  captureIdx: index('ib_vision_reviews_capture_idx').on(t.captureId),
}))

// One row says that the owner was told of a kind of event of a run on a day; it is written only when the message was recorded.
export const ibDayNotices = mysqlTable('ib_day_notices', {
  runId: int('run_id').notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  kind: mysqlEnum('kind', ['take-profit', 'settle-waiting', 'split-fraction']).notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.runId, t.tradeDate, t.kind] }),
}))

export const ibSettledDays = mysqlTable('ib_settled_days', {
  runId: int('run_id').notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  how: mysqlEnum('how', ['assumed', 'manual']).notNull(),
  // The settle record or cycle end that wrote the mark; null for a mark written before the record existed or by `mark`.
  settleId: int('settle_id'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.runId, t.tradeDate] }),
}))

// One row per settle (or accepted cycle end): what it wrote is the fills and the marks that carry its id, and the run's greatest fill and correction ids after it.
export const ibSettles = mysqlTable('ib_settles', {
  id: int('id').primaryKey().autoincrement(),
  runId: int('run_id').notNull(),
  cycleId: int('cycle_id').notNull(),
  how: mysqlEnum('how', ['assumed', 'manual', 'close']).notNull(),
  endedCycle: boolean('ended_cycle').notNull(),
  fillHighId: int('fill_high_id').notNull(),
  correctionHighId: int('correction_high_id').notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runIdx: index('ib_settles_run_idx').on(t.runId),
}))
