import { normTicker } from '../db/repos-bars'
import { storeReference } from '../domain/ib/reference-price'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { DayDeps } from '../pipeline/day'
import { sendChangedOrders } from './ib-orders'

/** New York time from which nothing is sent by itself when the day's reference price arrives: the owner's own "Resend" does it then. */
export const AUTO_REPLACE_UNTIL = '09:30'

/**
 * Stores the ticker's reference price for New York's today (a pre-market price, else the day's stored 04:00 candle) and, only when this
 * call's own insert stored it (a call that finds the row stored sends nothing: the price is the one cause this step answers for), sends the
 * replacing orders of each active run of `runs` on the ticker whose last sent orders were provisional. The clock is read right before each
 * run, which is served only while it is before 09:30 and the order day is today. It runs inside a pass of the 04:30 job and never waits for
 * one. Answers the number of runs sent orders. Never throws; a run that goes wrong is logged and the others go on.
 */
export async function finalizeReference(deps: DayDeps, ticker: string, runs: readonly IbRunRow[]): Promise<number> {
  let sent = 0
  try {
    const stored = await storeReference(deps, ticker, nyNowOf(deps).today)
    if (stored === null || !stored.storedNow) return 0
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
    for (const run of runs.filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(ticker))) {
      const now = nyNowOf(deps)
      if (now.time >= AUTO_REPLACE_UNTIL || orderDay(now) !== now.today) break
      try {
        if (await sendChangedOrders(run, deps.digestLang, { repos: deps.repos, now, notify }, { onlyReplace: true, afterProvisional: true })) sent++
      } catch (e) {
        console.error('[ib-reference] run failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('[ib-reference] ticker failed:', ticker, String(e))
  }
  return sent
}

/** The pass's step: `finalizeReference` for each distinct ticker of the active runs of `runs` that is not in `pending`, one after the other. */
export async function finalizePass(deps: DayDeps, runs: readonly IbRunRow[], pending: ReadonlySet<string>): Promise<number> {
  let sent = 0
  for (const ticker of new Set(runs.filter((r) => r.status === 'active').map((r) => r.ticker))) {
    if (!pending.has(ticker)) sent += await finalizeReference(deps, ticker, runs)
  }
  return sent
}
