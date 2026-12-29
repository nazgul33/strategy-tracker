import { BrokerError, type BrokerErrorKind } from '../errors'
import type { AccountSecrets, PlatformDeps, StoredToken } from '../types'
import { codeOf, describeBody, makeMasker, maskedMessage, request, type Answer } from './http'
import { meritzInstant } from './times'

/** The `rsp_cd` of a token answer that speaks of the app key or secret. */
const CREDENTIAL_CODES: readonly string[] = ['EGW00103', 'EGW00116']

/**
 * Why a token request gave no token. `login`, which sends the owner to his credentials, only when the answer speaks of them: a
 * body that is not JSON, a timeout, a rate limit or a server error without a code is `unreachable`, and a code we do not know is `refused`,
 * as it may be a passing limit.
 */
function failureKind({ status, ok, body }: Answer, code: string): BrokerErrorKind {
  if (body === null) return 'unreachable'
  if (CREDENTIAL_CODES.includes(code)) return 'login'
  if (status === 408 || status === 429) return 'unreachable'
  if (!code && (status === 400 || status === 401 || status === 403)) return 'login'
  if (status >= 500 && !code) return 'unreachable'
  return ok && !code ? 'parse' : 'refused'
}

const WORDS: Record<BrokerErrorKind, string> = {
  login: 'Meritz refused the token request',
  refused: 'Meritz refused the token request',
  unreachable: 'Meritz did not answer the token request',
  parse: 'Meritz answered the token request without a usable token',
}

/**
 * When a token ends. `expires_in` is the nominal life even for a token that already lives, so an earlier `expires_date` wins.
 * Null for a token that has already ended: Meritz hands one back for a short while after its end.
 */
function expiryOf(now: number, seconds: number, expiresDate: unknown): number | null {
  const nominal = now + seconds * 1000
  const end = typeof expiresDate === 'string' ? meritzInstant(expiresDate) : null
  if (end === null) return nominal
  return end > now ? Math.min(end, nominal) : null
}

export interface TokenKeeper { token(): Promise<string>; renew(): Promise<string>; current(): string | null }

export function makeTokenKeeper(secrets: AccountSecrets, deps: PlatformDeps, baseUrl: string): TokenKeeper {
  let held: StoredToken | null = null
  let looking: Promise<string> | null = null
  let issuing: Promise<string> | null = null
  let renewing: Promise<string> | null = null
  const mask = makeMasker(secrets, () => held?.token ?? null)
  const fresh = (t: StoredToken) => t.expiresAt > deps.now()

  async function issue(): Promise<string> {
    const { appKey = '', appSecret = '', macAddress = '' } = secrets.credentials
    const form = `grant_type=client_credentials&client_id=${encodeURIComponent(appKey)}&client_secret=${encodeURIComponent(appSecret)}&scope=login`
    const answer = await request(deps.fetch, mask, `${baseUrl}/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', mac_address: macAddress },
      body: form,
    })
    const { ok, status, body } = answer
    const token = body?.access_token
    const expiresIn = body?.expires_in
    const seconds = typeof expiresIn === 'number' ? expiresIn : typeof expiresIn === 'string' && expiresIn.trim() !== '' ? Number(expiresIn) : NaN
    if (!ok || typeof token !== 'string' || token === '' || !Number.isFinite(seconds) || seconds <= 0) {
      const code = codeOf(body?.rsp_cd)
      const kind = failureKind(answer, code)
      const said = kind === 'parse' ? WORDS.parse : `${WORDS[kind]}: ${describeBody(body) || `http-${status}`}`
      throw new BrokerError(kind, kind === 'parse' ? 'bad-token-answer' : code || `http-${status}`, maskedMessage(mask, said))
    }
    const expiresAt = expiryOf(deps.now(), seconds, body?.expires_date)
    if (expiresAt === null) {
      throw new BrokerError('unreachable', 'token-not-ready', maskedMessage(mask, 'Meritz handed back a token that has already ended; a new one is not ready yet'))
    }
    held = { token, expiresAt }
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
