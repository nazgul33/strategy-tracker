import { prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { Lang } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import type { IbLoadRepos } from '../domain/ib/load'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import { referencePrice } from '../domain/ib/reference-price'
import type { IbDayLogRepo, IbLogKind, IbRunRepo, IbRunRow } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { closeOn } from '../domain/ib/split-check'
import type { NewPriceSplit } from '../domain/repo-types'
import type { BroadcastDeps } from './broadcast'
import { sendChangedOrders } from './ib-orders'

export interface IbAfterSplitDeps {
  repos: IbLoadRepos & { ibRunRepo: Pick<IbRunRepo, 'list'>; ibDayLogRepo: Pick<IbDayLogRepo, 'latestForDate'> } & Pick<BroadcastDeps<number>, 'notificationRepo'>
  /** Where orders messages go. */
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: Lang
  today: () => string
  now?: () => Date
  /** The 04:30 job's pre-market fetch; left out, the day's reference price is the last close. */
  fetchPreMarketPrice?: (ticker: string, date: ISODate) => Promise<bigint | null>
}

const ANY_KIND: readonly IbLogKind[] = ['morning', 'resend', 'provisional', 'skipped', 'paused']

/**
 * Why a skipped row was written: the `blocked` of the plan state the row stores (`skippedDay` logs the plan it skipped on, and a plan
 * that is `split-expected` says so there). Null for a state that cannot be read.
 */
function blockedOf(stateJson: string): unknown {
  try {
    return (JSON.parse(stateJson) as { blocked?: unknown } | null)?.blocked ?? null
  } catch {
    return null
  }
}

/**
 * After a split is recorded: every active IB run on its ticker whose newest log row of today is a skipped day written for an expected
 * split, and that has no sent row today, gets its orders through the path that sends changed orders after a settle. That path sends
 * nothing while the plan is still blocked (another entry waits) or provisional, and the plan shows the recorded split as assumed.
 * A provisional plan is avoided: today's reference price is stored first when it is not (once for the ticker), as the 04:30 job would for a
 * planned run: the pre-market price, else the last close of the day before, which the split's record has just refreshed to the new basis.
 * With neither, nothing is stored and nothing is sent. The step acts only while the order day is today: once the day's session is over the
 * orders are left to the next morning's 04:30 job, which plans the run with that morning's pre-market price (one log line says so).
 * A run that has been sent since (this one or a resend) is left alone, so a second record sends nothing. Never rejects.
 */
export function makeIbAfterSplit(deps: IbAfterSplitDeps): (split: Pick<NewPriceSplit, 'ticker'>) => Promise<void> {
  const { repos } = deps
  const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }

  async function waitingRuns(split: Pick<NewPriceSplit, 'ticker'>, today: ISODate): Promise<IbRunRow[]> {
    const runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(split.ticker))
    const waiting: IbRunRow[] = []
    for (const run of runs) {
      try {
        if (await repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) continue
        const newest = await repos.ibDayLogRepo.latestForDate(run.id, today, ANY_KIND)
        if (newest?.kind === 'skipped' && blockedOf(newest.stateJson) === 'split-expected') waiting.push(run)
      } catch (e) {
        console.error('ib orders after a recorded split failed:', { runId: run.id }, String(e))
      }
    }
    return waiting
  }

  /** False when the day has no reference price and none could be made. */
  async function ensureReference(ticker: string, day: ISODate): Promise<boolean> {
    const closes = await repos.priceHistoryRepo.listForTicker(ticker)
    const ref = await referencePrice({ repos, fetchPreMarketPrice: deps.fetchPreMarketPrice }, ticker, day, closeOn(closes, prevTradingDay(day)))
    if (ref === null) console.error('ib orders after a recorded split: no reference price for the day, nothing sent:', { ticker: normTicker(ticker), day })
    return ref !== null
  }

  return async (split) => {
    try {
      const now = nyNowOf(deps)
      const runs = await waitingRuns(split, now.today)
      if (runs.length === 0) return
      // The record came before the close of the day the runs were skipped. After it the order day is tomorrow's: storing its reference price
      // now would take the place of the pre-market price the 04:30 job stores, and its orders would go out the evening before.
      const day = orderDay(now)
      if (day !== now.today) {
        console.log('ib orders after a recorded split: the order day is not today, the orders are left to the morning job:', { ticker: normTicker(split.ticker), today: now.today, orderDay: day })
        return
      }
      if (!(await ensureReference(split.ticker, day))) return
      for (const run of runs) await sendChangedOrders(run, deps.lang, { repos, now, notify })
    } catch (e) {
      console.error('ib orders after a recorded split failed:', normTicker(split.ticker), String(e))
    }
  }
}

/** Runs the steps one after the other; a step that rejects is logged and does not stop the ones after it. */
export function inOrder<A extends unknown[]>(label: string, steps: ((...args: A) => Promise<void>)[]): (...args: A) => Promise<void> {
  return async (...args) => {
    for (const step of steps) {
      try {
        await step(...args)
      } catch (e) {
        console.error(label, String(e))
      }
    }
  }
}
