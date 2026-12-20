import type { StoredToken, TokenStore } from '@st/brokers'
import type { BrokerAccountRepo } from '../../domain/broker/repo-types'
import type { SecretBox } from './secret-box'

/**
 * One account's token, sealed in `broker_accounts`. An error from the repository or the box can carry SQL
 * parameters (the token itself), so it is replaced by one that names only the operation and the account.
 */
export function makeTokenStore(deps: { repo: BrokerAccountRepo; box: SecretBox; accountId: number; log: (line: string) => void }): TokenStore {
  const { repo, box, accountId, log } = deps
  const failed = (op: string): Error => new Error(`token store ${op} failed for account ${accountId}`)

  return {
    async get() {
      let stored: { tokenEnc: string; expiresAt: number } | null
      try {
        stored = await repo.getToken(accountId)
      } catch {
        throw failed('get')
      }
      if (stored === null) return null
      try {
        return { token: await box.open(stored.tokenEnc, 'broker-token'), expiresAt: stored.expiresAt }
      } catch {
        log('token unreadable')
        return null
      }
    },
    async put(t: StoredToken) {
      try {
        await repo.putToken(accountId, await box.seal(t.token, 'broker-token'), t.expiresAt)
      } catch {
        throw failed('put')
      }
    },
    async clear() {
      try {
        await repo.clearToken(accountId)
      } catch {
        throw failed('clear')
      }
    },
  }
}
