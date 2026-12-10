import { mysqlTable, bigint, int, varchar, date, timestamp, mysqlEnum, index, primaryKey } from 'drizzle-orm/mysql-core'

// Intraday candles keyed by (ticker, bar_size, start_at). Prices and volume are in the share terms of the newest provider split
// recorded for the ticker: recording a provider's split adjusts every row dated before it. The provider keeps a 30-minute candle
// for 60 days only, so a row cannot be fetched again.
export const priceBars = mysqlTable('price_bars', {
  ticker: varchar('ticker', { length: 16 }).notNull(),
  barSize: mysqlEnum('bar_size', ['30m', '1h']).notNull(),
  startAt: bigint('start_at', { mode: 'number' }).notNull(),
  tradeDate: date('trade_date', { mode: 'string' }).notNull(),
  session: mysqlEnum('session', ['pre', 'regular', 'post']).notNull(),
  open: bigint('open', { mode: 'bigint' }).notNull(),
  high: bigint('high', { mode: 'bigint' }).notNull(),
  low: bigint('low', { mode: 'bigint' }).notNull(),
  close: bigint('close', { mode: 'bigint' }).notNull(),
  volume: bigint('volume', { mode: 'bigint' }).notNull(),
  fetchedAt: timestamp('fetched_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.ticker, t.barSize, t.startAt] }),
  tickerDayIdx: index('price_bars_ticker_day_idx').on(t.ticker, t.barSize, t.tradeDate),
}))

// The tickers whose candles are collected, and which sizes have had their backfill.
export const priceBarTickers = mysqlTable('price_bar_tickers', {
  ticker: varchar('ticker', { length: 16 }).primaryKey(),
  source: mysqlEnum('source', ['run', 'owner', 'sim']).notNull(),
  backfilled30mAt: timestamp('backfilled_30m_at', { mode: 'string' }),
  backfilled1hAt: timestamp('backfilled_1h_at', { mode: 'string' }),
  // set while the provider's prices have changed like a split that is not recorded: nothing is stored for the ticker until an answer agrees
  heldAt: timestamp('held_at', { mode: 'string' }),
  // what the check that held it saw: candles compared, how many of them differed, and the typical ratio of the new price to the stored one in millionths
  heldCompared: int('held_compared'),
  heldDiffered: int('held_differed'),
  heldFactorPpm: bigint('held_factor_ppm', { mode: 'number' }),
  // the trade date of the newest candle that differed when it was held (a later hold keeps the later day): only candles dated on or before it say whether the hold may end
  heldThrough: date('held_through', { mode: 'string' }),
  // the New York day of the last "Start again": a provider's split dated on or before it changes none of the ticker's candles, which were fetched in the terms of that day
  restartedOn: date('restarted_on', { mode: 'string' }),
  // when the owner was asked about the hold; a new hold, a release and a restart clear it
  askedAt: timestamp('asked_at', { mode: 'string' }),
  // the New York day a simulation last asked for the ticker's candles; a new request clears removal_told_on
  simUsedOn: date('sim_used_on', { mode: 'string' }),
  // the New York day the ticker's candles were last in use by a run, the owner's list or a simulation
  usedOn: date('used_on', { mode: 'string' }),
  // the New York day the owner was told the ticker's candles will be removed
  removalToldOn: date('removal_told_on', { mode: 'string' }),
  // what the last collection of the ticker ended in and when, and how many ended failed or no-data in a row
  lastOutcome: varchar('last_outcome', { length: 16 }), lastOutcomeAt: timestamp('last_outcome_at', { mode: 'string' }),
  failStreak: int('fail_streak').notNull().default(0),
  // when the hold was last released; a new hold and a restart clear it
  releasedAt: timestamp('released_at', { mode: 'string' }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
})
