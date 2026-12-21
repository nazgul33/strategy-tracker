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
  createdAt: timestamp('created_at', { mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  nicknameUnique: uniqueIndex('broker_accounts_nickname_unique').on(t.nickname),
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
