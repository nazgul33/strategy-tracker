// The stored broker accounts and the symbols a platform has resolved. No import of @st/brokers: these types stand alone.
// Instants are epoch milliseconds.

export interface AccountSettings { fields: Record<string, string>; secretKeys: string[] }

export interface BrokerAccountRow {
  id: number
  nickname: string
  platform: string
  accountLast4: string
  secretsEnc: string
  settings: AccountSettings
  lastCheck: unknown | null
  lastCheckAt: number | null
  createdAt: number
  updatedAt: number
}

export interface NewBrokerAccount {
  nickname: string
  platform: string
  accountLast4: string
  secretsEnc: string
  settings: AccountSettings
}

export interface BrokerAccountPatch {
  nickname?: string
  accountLast4?: string
  secretsEnc?: string
  settings?: AccountSettings
  clearToken?: boolean
  clearCheck?: boolean
}

export const NICKNAME_UNIQUE = 'broker_accounts_nickname_unique'

export interface BrokerAccountRepo {
  /** Every account, by id. */
  list(): Promise<BrokerAccountRow[]>
  get(id: number): Promise<BrokerAccountRow | null>
  /** A taken nickname throws the driver's duplicate-key error (`NICKNAME_UNIQUE`). */
  insert(row: NewBrokerAccount): Promise<number>
  /** Sets `updated_at` to now; false when there is no such row. */
  update(id: number, patch: BrokerAccountPatch): Promise<boolean>
  remove(id: number): Promise<boolean>
  getToken(id: number): Promise<{ tokenEnc: string; expiresAt: number } | null>
  putToken(id: number, tokenEnc: string, expiresAt: number): Promise<void>
  clearToken(id: number): Promise<void>
  /** Stores the check as JSON with `last_check_at` set to now; answers the stored instant, null when there is no such row. */
  putCheck(id: number, check: unknown): Promise<number | null>
}

export interface BrokerSymbolRepo {
  get(platform: string, ticker: string): Promise<{ orderExchange: string; priceExchange: string; resolvedAt: number } | null>
  /** An upsert; `resolved_at` is set to now. */
  put(platform: string, ref: { ticker: string; orderExchange: string; priceExchange: string }): Promise<void>
}
