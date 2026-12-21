import { BrokerError } from './errors'

const DECIMAL = /^(-?)(?:(\d+)(?:\.(\d+))?|\.(\d+))$/

/** Decimal text or a number to myriadths (4 decimals), rounded half away from zero. */
export function toMyriadths(v: string | number): bigint {
  const m = DECIMAL.exec(String(v).trim())
  if (!m) throw new BrokerError('parse', 'bad-number')
  const [, sign, whole = '0', fracAfterWhole, fracOnly] = m
  const padded = (fracAfterWhole ?? fracOnly ?? '').padEnd(5, '0')
  let n = BigInt(whole) * 10_000n + BigInt(padded.slice(0, 4))
  if (padded.charCodeAt(4) >= 53) n += 1n
  return sign ? -n : n
}

export function toMyriadthsOrNull(v: string | number | null | undefined): bigint | null {
  if (v === null || v === undefined || v === '') return null
  return toMyriadths(v)
}

/** The whole part of a share count, and whether a fraction was held back. */
export function toShares(v: string | number): { shares: number; fraction: boolean } {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(v).trim())
  const shares = m ? Number(m[1]) : Number.NaN
  if (!m || !Number.isSafeInteger(shares)) throw new BrokerError('parse', 'bad-shares')
  return { shares, fraction: /[1-9]/.test(m[2] ?? '') }
}
