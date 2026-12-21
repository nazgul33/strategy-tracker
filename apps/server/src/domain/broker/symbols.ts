import type { PlatformSession, SymbolRef } from '@st/brokers'
import type { BrokerSymbolRepo } from './repo-types'

/** The cached exchanges when present (the ticker is trimmed and upper-cased first, as sessions store it); otherwise the session's answer, stored when it is a hit. A miss is never cached. */
export async function resolveCached(
  deps: { symbolRepo: BrokerSymbolRepo; platform: string; session: Pick<PlatformSession, 'resolve'> },
  given: string,
): Promise<SymbolRef | null> {
  const ticker = given.trim().toUpperCase()
  const cached = await deps.symbolRepo.get(deps.platform, ticker)
  if (cached) return { ticker, orderExchange: cached.orderExchange, priceExchange: cached.priceExchange }
  const ref = await deps.session.resolve(ticker)
  if (ref) await deps.symbolRepo.put(deps.platform, ref)
  return ref
}
