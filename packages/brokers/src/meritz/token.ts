import { BrokerError } from '../errors'
import type { AccountSecrets, PlatformDeps, StoredToken } from '../types'
import { codeOf, describeBody, makeMasker, maskedMessage, request } from './http'

export const TOKEN_RENEW_BEFORE_MS = 86_400_000

export interface TokenKeeper { token(): Promise<string>; renew(): Promise<string>; current(): string | null }

export function makeTokenKeeper(secrets: AccountSecrets, deps: PlatformDeps, baseUrl: string): TokenKeeper {
  let held: StoredToken | null = null
  let looking: Promise<string> | null = null
  let issuing: Promise<string> | null = null
  let renewing: Promise<string> | null = null
  const mask = makeMasker(secrets, () => held?.token ?? null)
  const fresh = (t: StoredToken) => t.expiresAt - deps.now() > TOKEN_RENEW_BEFORE_MS

  async function issue(): Promise<string> {
    const { appKey = '', appSecret = '', macAddress = '' } = secrets.credentials
    const form = `grant_type=client_credentials&client_id=${encodeURIComponent(appKey)}&client_secret=${encodeURIComponent(appSecret)}&scope=login`
    const answer = await request(deps.fetch, mask, `${baseUrl}/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', mac_address: macAddress },
      body: form,
    })
    const body = answer.body
    if (!answer.ok) {
      const code = codeOf(body?.rsp_cd) || `http-${answer.status}`
      throw new BrokerError('login', code, maskedMessage(mask, `Meritz refused the token request: ${describeBody(body) || code}`))
    }
    const token = body?.access_token
    const expiresIn = body?.expires_in
    const seconds = typeof expiresIn === 'number' ? expiresIn : typeof expiresIn === 'string' && expiresIn.trim() !== '' ? Number(expiresIn) : NaN
    if (typeof token !== 'string' || token === '' || !Number.isFinite(seconds) || seconds <= 0) {
      throw new BrokerError('login', 'bad-token-answer', 'Meritz answered the token request without a usable token')
    }
    held = { token, expiresAt: deps.now() + seconds * 1000 }
    await deps.tokenStore.put(held)
    deps.log('token issued')
    return token
  }

  function issueOnce(): Promise<string> {
    issuing ??= issue().finally(() => { issuing = null })
    return issuing
  }

  async function find(): Promise<string> {
    const stored = await deps.tokenStore.get()
    if (stored && fresh(stored)) {
      held = stored
      deps.log('token reused')
      return stored.token
    }
    return issueOnce()
  }

  return {
    current: () => held?.token ?? null,
    token() {
      if (held && fresh(held)) {
        deps.log('token reused')
        return Promise.resolve(held.token)
      }
      looking ??= find().finally(() => { looking = null })
      return looking
    },
    renew() {
      renewing ??= (async () => {
        await looking?.catch(() => undefined)
        held = null
        await deps.tokenStore.clear()
        return issueOnce()
      })().finally(() => { renewing = null })
      return renewing
    },
  }
}
