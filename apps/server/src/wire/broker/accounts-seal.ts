import type { AccountSecrets } from '@st/brokers'
import type { BrokerAccountRow } from '../../domain/broker/repo-types'
import type { SecretBox } from './secret-box'

/** What `secrets_enc` holds: the account number and the secret credential fields. */
export interface SealedSecrets { accountNumber: string; credentials: Record<string, string> }

export function sealAccount(box: SecretBox, secrets: SealedSecrets): Promise<string> {
  return box.seal(JSON.stringify({ accountNumber: secrets.accountNumber, credentials: secrets.credentials }), 'broker-secrets')
}

/** Opens `secrets_enc`; throws when it is unreadable or not of the stored shape. The error never carries the text. */
export async function openSealed(box: SecretBox, row: Pick<BrokerAccountRow, 'secretsEnc'>): Promise<SealedSecrets> {
  const plain = await box.open(row.secretsEnc, 'broker-secrets')
  let parsed: unknown
  try {
    parsed = JSON.parse(plain)
  } catch {
    throw new Error('sealed value unreadable')
  }
  const p = parsed as { accountNumber?: unknown; credentials?: unknown } | null
  const creds = p?.credentials
  if (
    typeof p?.accountNumber !== 'string' || typeof creds !== 'object' || creds === null || Array.isArray(creds) ||
    !Object.values(creds).every((v) => typeof v === 'string')
  ) throw new Error('sealed value unreadable')
  return { accountNumber: p.accountNumber, credentials: { ...(creds as Record<string, string>) } }
}

/** The session's `AccountSecrets`: the secrets and the plain fields together. */
export async function openAccount(box: SecretBox, row: Pick<BrokerAccountRow, 'secretsEnc' | 'settings'>): Promise<AccountSecrets> {
  const sealed = await openSealed(box, row)
  return { accountNumber: sealed.accountNumber, credentials: { ...row.settings.fields, ...sealed.credentials } }
}
