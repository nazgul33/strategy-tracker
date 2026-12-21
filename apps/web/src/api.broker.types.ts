// Wire types of /api/broker/accounts (apps/server/src/http/routes/broker-accounts.ts), mirrored here as the web's own types.
// Instants are ISO strings; a secret is never on the wire back: only its `hasSecret` flag and the account number's last 4 digits.

export type BrokerCheckDto =
  | { ok: true; accountNumber: 'match' | 'mismatch' | 'unchecked'; usdOrderable: string; holdings: number; prices: 'realtime' | 'delayed' | 'unknown' }
  | { ok: false; reason: 'login' | 'unreachable' | 'refused' | 'unexpected' | 'secrets-unreadable'; code: string; detail: string };

export interface BrokerCredentialFieldDto {
  key: string;
  labelKey: string;
  secret: boolean;
  maxLength: number;
  unique: boolean;
}

export interface BrokerPlatformDto {
  id: string;
  credentials: BrokerCredentialFieldDto[];
}

export interface BrokerAccountDto {
  id: number;
  nickname: string;
  platform: string;
  accountLast4: string;
  /** the values of the credential fields that are not secret */
  fields: Record<string, string>;
  /** for each secret field, whether a value is stored */
  hasSecret: Record<string, boolean>;
  lastCheck: BrokerCheckDto | null;
  lastCheckAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BrokerAccountsDto {
  /** false when the server has no BROKER_SECRET_KEY: nothing can be stored or tested */
  storable: boolean;
  platforms: BrokerPlatformDto[];
  accounts: BrokerAccountDto[];
}

export interface BrokerAccountInput {
  nickname?: string;
  platform?: string;
  accountNumber?: string;
  credentials: Record<string, string>;
}
