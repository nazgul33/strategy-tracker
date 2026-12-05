import type { Lang } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { storeReference } from '../domain/ib/reference-price'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRepos, IbRunRow } from '../domain/ib/repo-types'
import type { IbReadDeps } from '../domain/ib/runs'
import type { CollectOutcome } from '../market/price-bars'
import type { DayDeps } from '../pipeline/day'
import { ibMorningBusy, ibMorningIdle } from '../pipeline/ib-morning-state'
import type { BroadcastDeps } from './broadcast'
import { sendChangedOrders } from './ib-orders'
import { noticePremarketFraction } from './ib-split-fraction'
import { holdSplitJumps } from './ib-split-jump'

/** New York time from which nothing is sent by itself when the day's reference price arrives: the owner's own "Resend" does it then. */
export const AUTO_REPLACE_UNTIL = '09:30'

/** What a replacement needs: the repositories, the clock (`today`, and `now` when it is injected), the chats to tell and their language. */
export interface ReplaceEnv {
  repos: IbReadDeps['repos'] & Pick<IbRepos, 'ibDayNoticeRepo'>
  today: () => string
  now?: () => Date
  notify: BroadcastDeps<number>
  lang: Lang
}

/**
 * Sends the replacing orders of each active run of `runs` on the ticker whose last sent orders were provisional, once the day's reference
 * price is stored (`onlyReplace`, `afterProvisional`: nothing for a blocked or still provisional plan, for orders equal to the sent ones or
 * for a day with none sent). The clock is read right before each run, which is served only while it is before 09:30 and the order day is
 * today. Answers the number of runs sent orders. Never throws; a run that goes wrong is logged and the others go on.
 */
export async function replaceProvisional(env: ReplaceEnv, ticker: string, runs: readonly IbRunRow[]): Promise<number> {
  let sent = 0
  for (const run of runs.filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(ticker))) {
    const now = nyNowOf(env)
    if (now.time >= AUTO_REPLACE_UNTIL || orderDay(now) !== now.today) break
    try {
      if (await sendChangedOrders(run, env.lang, { repos: env.repos, now, notify: env.notify }, { onlyReplace: true, afterProvisional: true })) sent++
    } catch (e) {
      console.error('[ib-reference] run failed:', { runId: run.id }, String(e))
    }
  }
  return sent
}

/**
 * Stores the ticker's reference price for New York's today (a pre-market price, else the day's stored 04:00 candle) and, only when this
 * call's own insert stored it (a call that finds the row stored sends nothing: the price is the one cause this step answers for), holds
 * the runs the price shows a split on (`holdSplitJumps`), tells a fractional move once (`noticePremarketFraction`) and then sends the replacing orders of each other active run of `runs` on the
 * ticker (`replaceProvisional`). It runs inside a pass of the 04:30 job and never
 * waits for one. Answers the number of runs sent orders. Never throws.
 */
export async function finalizeReference(deps: DayDeps, ticker: string, runs: readonly IbRunRow[]): Promise<number> {
  try {
    const stored = await storeReference(deps, ticker, nyNowOf(deps).today)
    if (stored === null || !stored.storedNow) return 0
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
    const env = { repos: deps.repos, today: deps.today, now: deps.now, notify, lang: deps.digestLang }
    // A run a pre-market jump holds is paused before any replacement is sent: only the others are replaced.
    const held = await holdSplitJumps(env, ticker, runs)
    await noticePremarketFraction(env, ticker, runs, nyNowOf(deps).today)
    return await replaceProvisional(env, ticker, runs.filter((r) => !held.includes(r.id)))
  } catch (e) {
    console.error('[ib-reference] ticker failed:', ticker, String(e))
    return 0
  }
}

/**
 * The candle job's step, after a run's collector, notices and take-profit line: for each distinct ticker (`normTicker`) of an active or paused
 * IB run whose 30-minute outcome in `outcomes` (upper-case keys, as the job writes them) is `stored`, `finalizeReference` with the runs: the
 * day's 04:00 candle is stored as the reference as soon as it is there, and the active runs whose provisional orders it changes are sent the
 * replacement before 09:30. A paused run's ticker is stored too (its resumed plan is final at once); only active runs are sent. 0 at once
 * when the order day is not today (after 16:00) or the repositories have no IB. It waits for a running pass of the 04:30 job first
 * (`ibMorningIdle`, one log line when a pass runs), so that a replacement never overtakes the message it replaces; `finalizeReference`
 * itself never waits, because it runs inside a pass. `stillCurrent` is asked before each ticker. Never throws.
 */
export async function referenceAfterCandles(deps: DayDeps, outcomes: Record<string, CollectOutcome>, stillCurrent: () => boolean = () => true): Promise<number> {
  let sent = 0
  try {
    const { ibRunRepo, ibRefPriceRepo } = deps.repos
    if (!ibRunRepo || !ibRefPriceRepo || !orderDayIsToday(deps)) return 0
    if (ibMorningBusy()) console.log('[ib-reference] a pass of the 04:30 job is running; waiting for it to return before the reference price is stored')
    await ibMorningIdle()
    const runs = (await ibRunRepo.list()).filter((r) => r.status === 'active' || r.status === 'paused')
    const tickers = new Set(runs.map((r) => normTicker(r.ticker)).filter((t) => outcomes[t] === 'stored'))
    for (const ticker of tickers) {
      if (!stillCurrent()) {
        console.log('[ib-reference] the job run was taken over, no more tickers are served')
        break
      }
      if (!orderDayIsToday(deps)) break
      sent += await finalizeReference(deps, ticker, runs)
    }
  } catch (e) {
    console.error('[ib-reference] step failed:', String(e))
  }
  return sent
}

const orderDayIsToday = (deps: DayDeps): boolean => {
  const now = nyNowOf(deps)
  return orderDay(now) === now.today
}

/** The pass's step: `finalizeReference` for each distinct ticker of the active runs of `runs` that is not in `pending`, one after the other. */
export async function finalizePass(deps: DayDeps, runs: readonly IbRunRow[], pending: ReadonlySet<string>): Promise<number> {
  let sent = 0
  for (const ticker of new Set(runs.filter((r) => r.status === 'active').map((r) => r.ticker))) {
    if (!pending.has(ticker)) sent += await finalizeReference(deps, ticker, runs)
  }
  return sent
}
