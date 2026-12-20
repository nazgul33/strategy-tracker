import { DomainError, isIsoDate, type ISODate } from '@st/core'
import { centsFromUsd, parseUsd } from '@st/core/money'
import { isInt32 } from './int32'

export const MIN_DATE = '1970-01-01'

/** A dollar string as myriadths; anything else, or a string that does not parse, is `DomainError(code)`. */
export function usd(v: unknown, code: string): bigint {
  if (typeof v !== 'string') throw new DomainError(code)
  try {
    return parseUsd(v)
  } catch {
    throw new DomainError(code)
  }
}

/** The side, shares and price checks of a typed fill, in that order: `invalid-side`, `invalid-shares`, `invalid-price`. */
export function parseSideSharesPrice(body: any): { side: 'buy' | 'sell'; shares: number; price: bigint } {
  const side = body?.side
  if (side !== 'buy' && side !== 'sell') throw new DomainError('invalid-side')
  const shares = body?.shares
  if (!isInt32(shares) || shares <= 0) throw new DomainError('invalid-shares')
  const price = usd(body?.price, 'invalid-price')
  if (price <= 0n || price > BigInt(Number.MAX_SAFE_INTEGER)) throw new DomainError('invalid-price')
  return { side, shares, price }
}

/** A fee that was given, in whole cents. The caller decides first what a missing, null or `''` fee means and calls this only for a given one. */
export function parseFeeCents(v: unknown): number {
  const dollars = usd(v, 'invalid-fee')
  if (dollars < 0n) throw new DomainError('invalid-fee')
  const fee = centsFromUsd(dollars)
  if (!isInt32(fee)) throw new DomainError('invalid-fee')
  return fee
}

/** `filledOn` as a real calendar date, not before `MIN_DATE`; else `invalid-date`. */
export function parseFilledOn(body: any): ISODate {
  if (!isIsoDate(body?.filledOn) || body.filledOn < MIN_DATE) throw new DomainError('invalid-date')
  return body.filledOn
}
