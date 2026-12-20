import type { CredentialField, PlatformId } from '@st/brokers'
import { readCheckWire, type CheckWire } from '../../domain/broker/check-wire'
import type { BrokerAccountRow } from '../../domain/broker/repo-types'

export interface PlatformWire { id: PlatformId; credentials: CredentialField[] }

/** An account as the web app sees it: no number, no secret value; `hasSecret` says what is stored. */
export interface AccountWire {
  id: number; nickname: string; platform: string; accountLast4: string
  fields: Record<string, string>; hasSecret: Record<string, boolean>
  lastCheck: CheckWire | null; lastCheckAt: string | null; createdAt: string; updatedAt: string // ISO instants
}

export interface AccountsListWire { storable: boolean; platforms: PlatformWire[]; accounts: AccountWire[] }

export class BrokerAccountError extends Error {
  constructor(readonly status: 400 | 404 | 409, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(code)
    this.name = 'BrokerAccountError'
  }
}

const iso = (at: number): string => new Date(at).toISOString()

export function toAccountWire(row: BrokerAccountRow): AccountWire {
  return {
    id: row.id, nickname: row.nickname, platform: row.platform, accountLast4: row.accountLast4,
    fields: { ...row.settings.fields },
    hasSecret: Object.fromEntries(row.settings.secretKeys.map((k) => [k, true])),
    lastCheck: readCheckWire(row.lastCheck),
    lastCheckAt: row.lastCheckAt === null ? null : iso(row.lastCheckAt),
    createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
  }
}
