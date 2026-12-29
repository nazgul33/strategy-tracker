// The stored broker accounts, the symbols a platform has resolved, and the run, order and fill rows of an account. No import of @st/brokers: these types stand alone.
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

export const NICKNAME_UNIQUE = 'broker_accounts_live_nickname_unique'

export interface BrokerAccountRepo {
  /** Every live account, by id; a retired account is left out. */
  list(): Promise<BrokerAccountRow[]>
  /** A retired account is null here: `labelOf` still reads it. */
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
  /**
   * Retires an account that has history: one update, guarded on `retired_at IS NULL`, that sets `retired_at`, empties `secrets_enc`
   * (an empty string never opens) and `settings_json`, and clears the token and the check. False when no live row was retired.
   */
  retire(id: number): Promise<boolean>
  /** What a panel shows of an account, a retired one included; null when there is no such row. */
  labelOf(id: number): Promise<{ nickname: string; platform: string; accountLast4: string; retired: boolean } | null>
}

/** Why a read failed: a `BrokerError` kind, `secrets` for stored credentials that do not open, `error` for anything else. */
export type ReadFailure = 'login' | 'secrets' | 'unreachable' | 'refused' | 'parse' | 'error'

/** How the reads of an account go. `lastTriedAt` is the last read that counted, good or failed; `failedAt` is the first failure of the outage that is open; `told*` is what the owner was last told of it. */
export interface AccountReadState {
  lastReadAt: number | null
  lastTriedAt: number | null
  failedAt: number | null
  failures: number
  failure: ReadFailure | null
  toldAt: number | null
  toldFailure: ReadFailure | null
}

export interface BrokerReadRepo {
  /** Null for an account that has no row yet. */
  get(accountId: number): Promise<AccountReadState | null>
  /** An upsert. */
  put(accountId: number, state: AccountReadState): Promise<void>
}

export interface BrokerSymbolRepo {
  get(platform: string, ticker: string): Promise<{ orderExchange: string; priceExchange: string; resolvedAt: number } | null>
  /** An upsert; `resolved_at` is set to now. */
  put(platform: string, ref: { ticker: string; orderExchange: string; priceExchange: string }): Promise<void>
}

export type BrokerLevel = 'manual' | 'semi' | 'full'
export type BrokerOrderStatus = 'asked' | 'sending' | 'open' | 'partly' | 'filled' | 'cancelling' | 'cancelled' | 'refused' | 'expired' | 'unknown'
export type BrokerRoute = 'run' | 'wait' | 'asked' | 'personal' | 'none'
export type BrokerOrderType = 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo' | 'other'

export interface RunBrokerRow { runId: number; accountId: number; level: BrokerLevel; createdAt: number }

/** A run on an account; `createdAt` is `run_brokers.created_at`. */
export interface AccountRun {
  runId: number; name: string; ticker: string; strategyKey: string; status: 'active' | 'paused' | 'closed'; level: BrokerLevel; createdAt: number
}

export interface RunBrokerRepo {
  get(runId: number): Promise<RunBrokerRow | null>
  // No insert here: the run repositories' create transactions write the row (NewRun.brokerAccountId).
  runsOnAccount(accountId: number): Promise<AccountRun[]>
  /** Account runs, every status, with their account's platform. */
  accountRuns(): Promise<Map<number, string>>
  /** Accounts that a run which is not closed names; never a retired one. */
  liveAccountIds(): Promise<number[]>
  /** Any `run_brokers` or `broker_orders` row. */
  accountHasRecords(accountId: number): Promise<boolean>
}

export interface BrokerOrderRow {
  id: number; accountId: number; runId: number | null; kind: 'order' | 'reservation'; parentId: number | null
  strategy: string | null; tradeDate: string; planRef: string | null; origin: 'app' | 'owner' | 'adopted'
  ticker: string; orderExchange: string; side: 'buy' | 'sell'; type: BrokerOrderType; price: bigint | null; shares: number
  status: BrokerOrderStatus; filledShares: number; brokerOrderNo: string | null; brokerOrderDate: string | null
  originalOrderNo: string | null; startsOn: string | null; endsOn: string | null; placedAt: number | null
  route: BrokerRoute; askedAt: number | null; answeredAt: number | null; takenAt: number | null; finalAt: number | null
  refusalCode: string | null; refusalText: string | null; createdAt: number; updatedAt: number
  /** The last fee seen on today's read (myriadths), and the filled shares it was seen at. */
  fee: bigint | null; feeShares: number | null
}
export type NewBrokerOrder = Omit<BrokerOrderRow, 'id' | 'askedAt' | 'answeredAt' | 'takenAt' | 'finalAt' | 'createdAt' | 'updatedAt'>
export type BrokerOrderPatch = Partial<Pick<BrokerOrderRow, 'status' | 'filledShares' | 'shares' | 'price' | 'orderExchange' | 'refusalCode' | 'refusalText' | 'parentId' | 'endsOn' | 'fee' | 'feeShares'>> & { final?: true }

export interface BrokerOrderRepo {
  byNumber(accountId: number, kind: 'order' | 'reservation', date: string, no: string): Promise<BrokerOrderRow | null>
  /** The account's orders (kind order) with this broker number on one of these order dates. */
  byNumberOnDates(accountId: number, no: string, dates: readonly string[]): Promise<BrokerOrderRow[]>
  insert(o: NewBrokerOrder): Promise<number>
  /** `final: true` sets `final_at` once (an already final row keeps its instant). */
  update(id: number, patch: BrokerOrderPatch): Promise<void>
  notFinal(accountId: number): Promise<BrokerOrderRow[]>
  /** `final_at` set, `taken_at` null, kind order. */
  finalUntaken(accountId: number): Promise<BrokerOrderRow[]>
  /** Guarded on `taken_at IS NULL`: true when this call took it. */
  markTaken(id: number): Promise<boolean>
  setRoute(id: number, route: BrokerRoute, runId: number | null): Promise<void>
  /** Guarded on route 'asked': true when this call answered. */
  answer(id: number, to: { route: 'run'; runId: number } | { route: 'personal' }): Promise<boolean>
  get(id: number): Promise<BrokerOrderRow | null>
  /** The run's orders dated `fromDate` or later, plus any of its orders that are not final. */
  forRun(runId: number, fromDate: string): Promise<BrokerOrderRow[]>
  /** The account's rows on the ticker that no run owns yet (`run_id` null, route `wait` or `none`; never `personal` or `asked`), dated `fromDate` or later, or not final. */
  unroutedFor(accountId: number, ticker: string, fromDate: string): Promise<BrokerOrderRow[]>
  /** Route 'asked'. */
  asksFor(accountId: number, ticker: string): Promise<BrokerOrderRow[]>
  liveReservations(accountId: number, day: string): Promise<BrokerOrderRow[]>
}

/** `fee` is in cents. */
export interface BrokerFillRow { id: number; brokerOrderId: number; execNo: string; shares: number; price: bigint; fee: number | null; filledAt: number }

export interface BrokerFillRepo {
  /** Inserts what is new (unique order and execution number); answers every row of the order, by exec_no order. */
  putMany(orderId: number, rows: Omit<BrokerFillRow, 'id' | 'brokerOrderId'>[]): Promise<BrokerFillRow[]>
  forOrder(orderId: number): Promise<BrokerFillRow[]>
}
