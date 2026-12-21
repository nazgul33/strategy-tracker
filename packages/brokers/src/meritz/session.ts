import { BrokerError } from '../errors'
import type { AccountCheck, AccountSecrets, NoticeHandlers, NoticeStream, Platform, PlatformDeps, PlatformSession } from '../types'
import { accountNumberMatches } from './account-match'
import { makeMeritzClient } from './client'
import { makeMasker, maskedMessage } from './http'
import { MERITZ_INFO } from './info'
import { readOrderHistory } from './history'
import { livePricesKind, resolveSymbol } from './prices'
import { readCash, readExecutions, readHoldings, readReservations, readTodayOrders } from './reads'
import { openNoticeStream } from './stream'

const TOKEN_NOT_VALID = 'EGW00121'

export function openMeritz(account: AccountSecrets, deps: PlatformDeps): PlatformSession {
  const c = makeMeritzClient(account, deps)
  const streams = new Set<NoticeStream>()
  /** What the first notice of the session said about the stored number. */
  let seen: 'match' | 'mismatch' | null = null
  let tokenRefused = false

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
      return { ok: true, accountNumber: seen ?? 'unchecked', usdOrderable, holdings: tickers.size, prices }
    } catch (e) {
      return failure(e)
    }
  }

  function notices(h: NoticeHandlers): NoticeStream {
    const stream = openNoticeStream({
      WebSocket: deps.WebSocket!,
      token: () => {
        if (!tokenRefused) return c.token()
        tokenRefused = false
        return c.renew()
      },
      sleep: deps.sleep,
      log: c.log,
    }, {
      notice(n) {
        if (seen === null && n.account.acno !== '') {
          seen = accountNumberMatches(account.accountNumber, n.account.acno, n.account.asno) ? 'match' : 'mismatch'
          c.log(`notice account number: ${seen}`)
        }
        h.notice(n)
      },
      state: (s) => h.state(s),
      trouble(t) {
        if (t.code === TOKEN_NOT_VALID) tokenRefused = true
        h.trouble({ code: t.code, detail: maskedMessage(c.mask, t.detail) })
      },
    })
    streams.add(stream)
    return stream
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
    ...(deps.WebSocket ? { notices } : {}),
    close: async () => {
      const open = [...streams]
      streams.clear()
      await Promise.all(open.map((s) => s.close()))
    },
  }
}

export const meritzPlatform: Platform = { info: MERITZ_INFO, open: openMeritz }
