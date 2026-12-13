import { DomainError } from '@st/core'
import { parseUsd } from '@st/core/money'

const MAX = BigInt(Number.MAX_SAFE_INTEGER)

/**
 * The order price a body carries. `undefined`: the field is absent, keep the stored value. `null`, an empty string and a zero clear it (a view
 * without an order price). A positive USD string or number gives myriadths; a leading `-` and anything else is `invalid-order-price`.
 */
export function parseOrderPriceField(v: unknown): bigint | null | undefined {
  if (v === undefined) return undefined
  if (v === null) return null
  let text: string
  if (typeof v === 'string') text = v.trim()
  else if (typeof v === 'number' && Number.isFinite(v)) {
    if (v < 0 || Object.is(v, -0)) throw new DomainError('invalid-order-price')
    text = String(v)
  }
  else throw new DomainError('invalid-order-price')
  if (text === '') return null
  if (text.startsWith('-')) throw new DomainError('invalid-order-price')
  let price: bigint
  try {
    price = parseUsd(text)
  } catch {
    throw new DomainError('invalid-order-price')
  }
  if (price === 0n) return null
  if (price < 0n || price > MAX) throw new DomainError('invalid-order-price')
  return price
}
