import { mysqlTable, int, bigint, varchar, mediumtext, date, timestamp, mysqlEnum, primaryKey, uniqueIndex } from 'drizzle-orm/mysql-core'

// What the owner answered to a split of a mean reversion or Value Rebalancing run's ticker: one row per run and split day. `run_id` is a
// `strategy_runs` id. The row never rewrites a fill, an order or a cycle; the strategies read their books through it.
export const runSplitAnswers = mysqlTable('run_split_answers', {
  id: int('id').autoincrement().primaryKey(),
  runId: int('run_id').notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  // the ratio answered (new shares for old ones in lowest terms); for `none`, the listed one; null for a `none` or `auto` answer of a hold whose ratio could not be read
  numerator: int('numerator'),
  denominator: int('denominator'),
  kind: mysqlEnum('kind', ['confirmed', 'edited', 'none', 'auto']).notNull(),
  // null for `none`
  sharesAfter: int('shares_after'),
  cashInLieuCents: bigint('cash_in_lieu_cents', { mode: 'number' }).notNull().default(0),
  // the balance the pre-fill was computed from
  sharesBefore: int('shares_before').notNull(),
  // mean reversion only: the stored bucket layout and cash the answer replaced, kept for the take-back
  stateBefore: mediumtext('state_before'),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  runDayIdx: uniqueIndex('run_split_answers_run_day_idx').on(t.runId, t.effectiveOn),
}))

// A run's split question that was sent, once per run and split day.
export const runSplitAsks = mysqlTable('run_split_asks', {
  runId: int('run_id').notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  askedAt: timestamp('asked_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.runId, t.effectiveOn] }),
}))
