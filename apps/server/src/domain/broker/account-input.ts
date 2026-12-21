import type { PlatformId, PlatformInfo } from '@st/brokers'

export interface AccountInput { nickname?: string; accountNumber?: string; platform?: PlatformId; credentials: Record<string, string> }
export type InputRefusal =
  | { error: 'invalid-nickname' | 'invalid-platform' | 'invalid-account-number' | 'immutable-field' }
  | { error: 'invalid-credential'; field: string }

type Target = { mode: 'add'; platforms: readonly PlatformInfo[] } | { mode: 'edit'; info: PlatformInfo }

const NICKNAME_MAX = 64
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/
const ACCOUNT_NUMBER = /^\d{6,20}$/

const has = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key)

function parseCredentials(raw: unknown, info: PlatformInfo, add: boolean): { given: Record<string, string> } | { refusal: InputRefusal } {
  const listed = new Map(info.credentials.map((f) => [f.key, f]))
  const given: Record<string, string> = {}
  if (raw !== undefined) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { refusal: { error: 'invalid-credential', field: info.credentials[0]?.key ?? '' } }
    for (const [key, value] of Object.entries(raw)) {
      const field = listed.get(key)
      if (!field || typeof value !== 'string') return { refusal: { error: 'invalid-credential', field: key } }
      const trimmed = value.trim()
      if (trimmed.length > field.maxLength) return { refusal: { error: 'invalid-credential', field: key } }
      if (trimmed !== '') given[key] = trimmed
    }
  }
  if (add) {
    for (const field of info.credentials) if (!has(given, field.key)) return { refusal: { error: 'invalid-credential', field: field.key } }
  }
  return { given }
}

export function parseAccountInput(body: unknown, target: Target): AccountInput | InputRefusal {
  const b: Record<string, unknown> = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  const add = target.mode === 'add'
  let info: PlatformInfo
  if (target.mode === 'add') {
    const found = typeof b.platform === 'string' ? target.platforms.find((p) => p.id === b.platform && p.orders !== null) : undefined
    if (!found) return { error: 'invalid-platform' }
    info = found
  } else {
    if (has(b, 'platform')) return { error: 'immutable-field' }
    info = target.info
  }

  const out: AccountInput = { credentials: {} }
  if (add) out.platform = info.id

  if (b.nickname !== undefined || add) {
    if (typeof b.nickname !== 'string') return { error: 'invalid-nickname' }
    const nickname = b.nickname.trim()
    if (nickname === '' || [...nickname].length > NICKNAME_MAX || CONTROL.test(nickname)) return { error: 'invalid-nickname' }
    out.nickname = nickname
  }

  if (b.accountNumber !== undefined || add) {
    if (typeof b.accountNumber !== 'string') return { error: 'invalid-account-number' }
    const number = b.accountNumber.replace(/[-\s]/g, '')
    if (!(number === '' && !add) && !ACCOUNT_NUMBER.test(number)) return { error: 'invalid-account-number' }
    if (number !== '') out.accountNumber = number
  }

  const credentials = parseCredentials(b.credentials, info, add)
  if ('refusal' in credentials) return credentials.refusal
  out.credentials = credentials.given
  return out
}
