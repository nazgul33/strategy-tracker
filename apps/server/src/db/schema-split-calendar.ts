import { mysqlTable, int, varchar, date, timestamp, mysqlEnum, index, uniqueIndex } from 'drizzle-orm/mysql-core'

// The stock splits a calendar announces (Nasdaq.com's list), one row per ticker and effective day. The calendar never records a
// split: these rows only say that one is expected, and what the owner and the app did about it.
export const splitCalendar = mysqlTable('split_calendar', {
  id: int('id').autoincrement().primaryKey(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  effectiveOn: date('effective_on', { mode: 'string' }).notNull(),
  // new shares for old ones in lowest terms; null when the list's text could not be read
  numerator: int('numerator'),
  denominator: int('denominator'),
  ratioText: varchar('ratio_text', { length: 32 }).notNull(),
  source: mysqlEnum('source', ['nasdaq']).notNull(),
  firstSeenAt: timestamp('first_seen_at', { mode: 'string' }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { mode: 'string' }).notNull().defaultNow(),
  // the number of reads in a row that lacked the row; two or more and it is gone
  missed: int('missed').notNull().default(0),
  // the owner's decisions
  dismissedAt: timestamp('dismissed_at', { mode: 'string' }),
  askAfter: date('ask_after', { mode: 'string' }),
  acknowledgedAt: timestamp('acknowledged_at', { mode: 'string' }),
  // what the owner was told
  announcedAt: timestamp('announced_at', { mode: 'string' }),
  goneToldAt: timestamp('gone_told_at', { mode: 'string' }),
  askedAt: timestamp('asked_at', { mode: 'string' }),
}, (t) => ({
  keyIdx: uniqueIndex('split_calendar_source_ticker_day_idx').on(t.source, t.ticker, t.effectiveOn),
  tickerIdx: index('split_calendar_ticker_idx').on(t.ticker),
}))
