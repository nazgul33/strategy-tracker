import type { PlatformSession, SymbolRef } from '@st/brokers'
import type { BrokerSymbolRepo } from './repo-types'

/** The cached exchanges when present; otherwise the session's answer, stored when it is a hit. A miss is never cached. */
export async function resolveCached(
  deps: { symbolRepo: BrokerSymbolRepo; platform: string; session: Pick<PlatformSession, 'resolve'> },
  ticker: string,
): Promise<SymbolRef | null> {
  const cached = await deps.symbolRepo.get(deps.platform, ticker)
  if (cached) return { ticker, orderExchange: cached.orderExchange, priceExchange: cached.priceExchange }
  const ref = await deps.session.resolve(ticker)
  if (ref) await deps.symbolRepo.put(deps.platform, ref)
  return ref
}
