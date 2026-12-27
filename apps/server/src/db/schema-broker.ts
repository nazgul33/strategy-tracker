import { sql } from 'drizzle-orm'
import { mysqlTable, int, varchar, char, text, timestamp, uniqueIndex, primaryKey } from 'drizzle-orm/mysql-core'

// One row per broker account the owner has registered. The secrets are sealed (`secrets_enc`); `settings_json` holds the
// non-secret fields and the names of the secret ones; the token and the last check are the platform's own state.
export const brokerAccounts = mysqlTable('broker_accounts', {
  id: int('id').autoincrement().primaryKey(),
  nickname: varchar('nickname', { length: 64 }).notNull(),
  platform: varchar('platform', { length: 16 }).notNull(),
  accountLast4: char('account_last4', { length: 4 }).notNull(),
  secretsEnc: text('secrets_enc').notNull(),
  settingsJson: text('settings_json').notNull(),
  tokenEnc: text('token_enc'),
  tokenExpiresAt: timestamp('token_expires_at', { mode: 'string' }),
  lastCheckJson: text('last_check_json'),
  lastCheckAt: timestamp('last_check_at', { mode: 'string' }),
  // Set when an account with history is removed: its secrets are wiped and it leaves every list, but its rows stay.
  retiredAt: timestamp('retired_at', { mode: 'string' }),
  // The nickname while the account is live, null once it is retired, so that a retired nickname can be used again.
  liveNickname: varchar('live_nickname', { length: 64 }).generatedAlwaysAs(sql`IF(retired_at IS NULL, nickname, NULL)`, { mode: 'stored' }),
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  liveNicknameUnique: uniqueIndex('broker_accounts_live_nickname_unique').on(t.liveNickname),
}))

// A ticker's order and price exchanges at a platform, resolved once and kept.
export const brokerSymbols = mysqlTable('broker_symbols', {
  platform: varchar('platform', { length: 16 }).notNull(),
  ticker: varchar('ticker', { length: 16 }).notNull(),
  orderExchange: varchar('order_exchange', { length: 8 }).notNull(),
  priceExchange: varchar('price_exchange', { length: 8 }).notNull(),
  resolvedAt: timestamp('resolved_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.platform, t.ticker] }),
}))

// How the reads of an account go (`domain/broker/read-outage.ts`): the last good one, the outage that is open and what the owner was told of it.
export const brokerAccountReads = mysqlTable('broker_account_reads', {
  accountId: int('account_id').primaryKey().references(() => brokerAccounts.id, { onDelete: 'cascade' }),
  lastReadAt: timestamp('last_read_at', { mode: 'string' }),
  lastTriedAt: timestamp('last_tried_at', { mode: 'string' }),
  failedAt: timestamp('failed_at', { mode: 'string' }),
  failures: int('failures').notNull().default(0),
  failure: varchar('failure', { length: 16 }),
  toldAt: timestamp('told_at', { mode: 'string' }),
  toldFailure: varchar('told_failure', { length: 16 }),
})
