import type { AccountCheck } from '@st/brokers'

export type CheckWire =
  | { ok: true; accountNumber: 'match' | 'mismatch' | 'unchecked'; usdOrderable: string; holdings: number; prices: 'realtime' | 'delayed' | 'unknown' }
  | { ok: false; reason: 'login' | 'unreachable' | 'refused' | 'unexpected' | 'secrets-unreadable'; code: string; detail: string }

const MATCHES = ['match', 'mismatch', 'unchecked']
const PRICES = ['realtime', 'delayed', 'unknown']
const REASONS = ['login', 'unreachable', 'refused', 'unexpected', 'secrets-unreadable']

export function toCheckWire(check: AccountCheck): CheckWire {
  if (!check.ok) return { ok: false, reason: check.reason, code: check.code, detail: check.detail }
  return { ok: true, accountNumber: check.accountNumber, usdOrderable: check.usdOrderable.toString(), holdings: check.holdings, prices: check.prices }
}

/** The stored check as a `CheckWire`, or null for anything not of that shape. */
export function readCheckWire(stored: unknown): CheckWire | null {
  if (typeof stored !== 'object' || stored === null) return null
  const c = stored as Record<string, unknown>
  if (c.ok === true) {
    if (!MATCHES.includes(c.accountNumber as string) || !PRICES.includes(c.prices as string)) return null
    if (typeof c.usdOrderable !== 'string' || !/^-?\d+$/.test(c.usdOrderable)) return null
    if (typeof c.holdings !== 'number' || !Number.isInteger(c.holdings)) return null
    return { ok: true, accountNumber: c.accountNumber as 'match', usdOrderable: c.usdOrderable, holdings: c.holdings, prices: c.prices as 'realtime' }
  }
  if (c.ok === false) {
    if (!REASONS.includes(c.reason as string) || typeof c.code !== 'string' || typeof c.detail !== 'string') return null
    return { ok: false, reason: c.reason as 'login', code: c.code, detail: c.detail }
  }
  return null
}
