import { BrokerError } from '../errors'
import { maskSecrets } from '../mask'
import type { AccountSecrets } from '../types'
import { MERITZ_TIMEOUT_MS } from './info'

const MESSAGE_MAX = 300
const CODE_MAX = 32

export interface Answer { status: number; ok: boolean; body: Record<string, unknown> | null }

/** A code or text from the answer: the NUL bytes Meritz mixes into `rsp_cd` stripped, then trimmed; a number is its digits. */
export function clean(value: unknown): string {
  if (typeof value === 'number') return String(value)
  return typeof value === 'string' ? value.replaceAll('\u0000', '').trim() : ''
}

/** The `rsp_cd` of an answer as a `BrokerError` code: cleaned and cut to 32 characters. */
export function codeOf(value: unknown): string {
  return clean(value).slice(0, CODE_MAX)
}

/** `encodeURIComponent` on each key and value: a space is `%20`, which `URLSearchParams` would write as `+`. */
export function queryString(query: Record<string, string>): string {
  return Object.entries(query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
}

/**
 * The masker of one account: its app key, app secret and the token held right now go through `maskSecrets`; the account
 * number is replaced whole by `****` and its last 4 digits (as Settings shows it), so no text holds more of it.
 */
export function makeMasker(secrets: AccountSecrets, currentToken: () => string | null): (text: string) => string {
  const account = secrets.accountNumber
  const shown = account.length > 4 ? `****${account.slice(-4)}` : '****'
  return (text) => {
    const masked = maskSecrets(text, [secrets.credentials.appKey, secrets.credentials.appSecret, currentToken()])
    return account ? masked.split(account).join(shown) : masked
  }
}

/** A masked message of at most 300 characters (masked first, so a cut never leaves half a secret). */
export function maskedMessage(mask: (text: string) => string, text: string): string {
  return mask(text).slice(0, MESSAGE_MAX)
}

/** The code, message and sub message of an answer body, as one line. */
export function describeBody(body: Record<string, unknown> | null): string {
  if (!body) return ''
  return [clean(body.rsp_cd), clean(body.rsp_msg), clean(body.rsp_sub_msg)].filter(Boolean).join(' ')
}

/** One timed request through the injected fetch. A thrown fetch is `unreachable`; a body that is no JSON object has `body: null`. */
export async function request(fetchFn: typeof fetch, mask: (text: string) => string, url: string, init: RequestInit): Promise<Answer> {
  let res: Response
  let text: string
  try {
    res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(MERITZ_TIMEOUT_MS) })
    text = await res.text()
  } catch (e) {
    const timeout = typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'TimeoutError'
    const reason = e instanceof Error ? e.message : String(e)
    throw new BrokerError('unreachable', timeout ? 'timeout' : 'network', maskedMessage(mask, `Meritz did not answer: ${reason}`))
  }
  let body: Record<string, unknown> | null = null
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>
  } catch { /* not JSON */ }
  return { status: res.status, ok: res.status >= 200 && res.status < 300, body }
}
