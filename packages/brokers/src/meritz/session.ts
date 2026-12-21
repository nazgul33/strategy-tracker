import { BrokerError } from '../errors'
import type { AccountCheck, AccountSecrets, Platform, PlatformDeps, PlatformSession } from '../types'
import { makeMeritzClient } from './client'
import { makeMasker, maskedMessage } from './http'
import { MERITZ_INFO } from './info'
import { readOrderHistory } from './history'
import { livePricesKind, resolveSymbol } from './prices'
import { readCash, readExecutions, readHoldings, readReservations, readTodayOrders } from './reads'

export function openMeritz(account: AccountSecrets, deps: PlatformDeps): PlatformSession {
  const c = makeMeritzClient(account, deps)

  async function failure(e: unknown): Promise<AccountCheck> {
    const stored = await deps.tokenStore.get().catch(() => null)
    const mask = makeMasker(account, () => stored?.token ?? null)
    const detail = maskedMessage(mask, e instanceof Error ? e.message : String(e))
    if (e instanceof BrokerError) return { ok: false, reason: e.kind === 'parse' ? 'unexpected' : e.kind, code: e.code, detail }
    return { ok: false, reason: 'unexpected', code: 'error', detail }
  }

  async function check(): Promise<AccountCheck> {
    try {
      const { usdOrderable } = await readCash(c)
      const held = await readHoldings(c)
      const prices = await livePricesKind(c)
      const tickers = new Set(held.filter((h) => h.shares > 0 || h.fraction).map((h) => h.ticker))
      return { ok: true, accountNumber: 'unchecked', usdOrderable, holdings: tickers.size, prices }
    } catch (e) {
      return failure(e)
    }
  }

  return {
    check,
    cash: () => readCash(c),
    holdings: () => readHoldings(c),
    resolve: (ticker) => resolveSymbol(c, ticker),
    todayOrders: () => readTodayOrders(c),
    ordersBetween: (from, to) => readOrderHistory(c, from, to),
    executions: (ref) => readExecutions(c, ref),
    reservations: (from, to) => readReservations(c, from, to),
    close: async () => {},
  }
}

export const meritzPlatform: Platform = { info: MERITZ_INFO, open: openMeritz }
