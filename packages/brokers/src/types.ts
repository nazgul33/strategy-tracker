import type { ISODate } from '@st/core'

export type PlatformId = 'meritz' | 'mpop'
export type OrderType = 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo'
export type Side = 'buy' | 'sell'

/** `unique`: no two accounts of the platform may hold the same value (Meritz: one token per app key). */
export interface CredentialField { key: string; labelKey: string; secret: boolean; maxLength: number; unique: boolean }

export interface PlatformInfo {
  id: PlatformId
  markets: readonly 'us'[]
  credentials: readonly CredentialField[]
  orders: null | { types: readonly OrderType[]; stopOrders: boolean; reservations: boolean; cutoffBeforeCloseMin: number }
  fills: readonly ('api' | 'screenshot')[]
  livePrices: boolean
}

export interface AccountSecrets { accountNumber: string; credentials: Readonly<Record<string, string>> }
export interface StoredToken { token: string; expiresAt: number } // epoch ms
/** Bound to one account. */
export interface TokenStore { get(): Promise<StoredToken | null>; put(t: StoredToken): Promise<void>; clear(): Promise<void> }
export interface PlatformDeps {
  fetch: typeof fetch
  now: () => number
  sleep: (ms: number) => Promise<void>
  tokenStore: TokenStore
  log: (line: string) => void
}

export type CheckFailure = 'login' | 'unreachable' | 'refused' | 'unexpected'
export type AccountCheck =
  | { ok: true; accountNumber: 'match' | 'mismatch' | 'unchecked'; usdOrderable: bigint; holdings: number; prices: 'realtime' | 'delayed' | 'unknown' }
  | { ok: false; reason: CheckFailure; code: string; detail: string } // detail masked, at most 300 chars

export interface Holding { ticker: string; orderExchange: string; kind: 'normal' | 'fractional' | 'loan'; shares: number; sellable: number; fraction: boolean }
export interface SymbolRef { ticker: string; orderExchange: string; priceExchange: string }
export interface OrderRef { orderNo: string; orderDate: ISODate }
export type OrderStatus = 'open' | 'partly' | 'filled' | 'cancelled' | 'refused'
export interface OrderState {
  ref: OrderRef; originalOrderNo: string | null; ticker: string; orderExchange: string; side: Side
  type: OrderType | 'other'; kind: 'new' | 'modify' | 'cancel'
  shares: number; filledShares: number; cancelledShares: number
  price: bigint | null; avgFillPrice: bigint | null; filledAmount: bigint; fee: bigint
  status: OrderStatus; refusal: string | null; placedAt: string; fraction: boolean
}
export interface Execution { execNo: string; orderNo: string; shares: number; price: bigint; amount: bigint; filledAt: string; fraction: boolean }
export interface ReservationRef { reservationNo: string; date: ISODate }
export interface ReservationState {
  ref: ReservationRef; ticker: string; orderExchange: string; side: Side; type: OrderType | 'other'
  kind: 'normal' | 'period-remaining' | 'period' | 'day' | 'other'
  submitAt: 'open' | 'close-10' | 'close-30' | 'open+30' | 'other'
  firstDay: ISODate; lastDay: ISODate; shares: number; filledShares: number; price: bigint | null
  cancelled: boolean; cancellable: boolean; fraction: boolean
}

export interface PlatformSession {
  check(): Promise<AccountCheck>
  cash(): Promise<{ usdOrderable: bigint }>
  holdings(): Promise<Holding[]>
  resolve(ticker: string): Promise<SymbolRef | null>
  todayOrders(): Promise<OrderState[]>
  executions(ref: OrderRef): Promise<Execution[]>
  reservations(from: ISODate, to: ISODate): Promise<ReservationState[]>
}

export interface Platform { info: PlatformInfo; open?: (account: AccountSecrets, deps: PlatformDeps) => PlatformSession }
