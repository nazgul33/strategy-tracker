import { BrokerError } from '../errors'
import type { SymbolRef } from '../types'
import type { MeritzClient } from './client'

/** The US exchanges in the order a ticker is looked for: the price-side code and the order-side vendor code of each. */
export const US_EXCHANGES: readonly { priceExchange: 'OQ' | 'NY' | 'AX'; orderExchange: '0537' | '0321' | '0066' }[] = [
  { priceExchange: 'OQ', orderExchange: '0537' },
  { priceExchange: 'NY', orderExchange: '0321' },
  { priceExchange: 'AX', orderExchange: '0066' },
]

/** True when the quote answers with the ticker's own code; an empty code or a refused read is a miss. */
export async function probePrice(c: MeritzClient, ticker: string, priceExchange: string, delayed: boolean): Promise<boolean> {
  try {
    const body = await c.get('/market/v1/overseas/prices', {
      mrkt_div_code: 'OV',
      mrkt_cls_code: priceExchange,
      iscd: ticker,
      dely_rltm_cls_code: delayed ? '1' : '0',
    })
    const data = body.data
    const iscd = typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as { iscd?: unknown }).iscd : undefined
    return typeof iscd === 'string' && iscd.trim() !== ''
  } catch (e) {
    if (e instanceof BrokerError && e.kind === 'refused') return false
    throw e
  }
}

export async function resolveSymbol(c: MeritzClient, ticker: string): Promise<SymbolRef | null> {
  const symbol = ticker.trim().toUpperCase()
  if (symbol === '') return null
  for (const x of US_EXCHANGES) {
    if (await probePrice(c, symbol, x.priceExchange, true)) return { ticker: symbol, orderExchange: x.orderExchange, priceExchange: x.priceExchange }
  }
  return null
}

/** Whether the account may read real-time quotes (AAPL on the Nasdaq is the probe), only delayed ones, or neither. */
export async function livePricesKind(c: MeritzClient): Promise<'realtime' | 'delayed' | 'unknown'> {
  if (await probePrice(c, 'AAPL', 'OQ', false)) return 'realtime'
  if (await probePrice(c, 'AAPL', 'OQ', true)) return 'delayed'
  return 'unknown'
}
