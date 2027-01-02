import type { ISODate } from '@st/core'
import type { PriceOfToday } from '@st/market-data'
import { langOf, type LangSource } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { closedForRun } from '../domain/ib/closed-answer'
import { closeFixedOf, dayStateOf } from '../domain/ib/day-plan'
import { expectedSplitNow } from '../domain/ib/expected-split'
import { fixDay } from '../domain/ib/fix-day'
import { ibNowOf, orderDay } from '../domain/ib/order-day'
import { storeReference } from '../domain/reference-price'
import type { IbDayLogRepo, IbRepos, IbRunRepo, IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import { sessionCloseOf } from '../domain/ib/session-close'
import type { SplitEventRepo } from '../domain/run-split-types'
import { withRunLock } from '../domain/run-lock'
import type { BroadcastDeps } from './broadcast'
import { sendIbOrdersFrom } from './ib-orders'
import { serveStoredPrice } from './ib-price-today'

export interface IbWaitingSendDeps {
  repos: IbPlanDeps['repos'] & { ibRunRepo: Pick<IbRunRepo, 'list' | 'get' | 'updateStatus'>; ibDayLogRepo: Pick<IbDayLogRepo, 'latestForDate'> } & Pick<IbRepos, 'ibDayNoticeRepo'> & Pick<BroadcastDeps<number>, 'notificationRepo'> & { splitEventRepo: Pick<SplitEventRepo, 'listForRun'> }
  /** Where orders messages go. */
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: LangSource
  today: () => string
  now?: () => Date
  /** The provider's price of today; without one, the day's newest finished pre-market or regular candle gives the reference price, and with neither nothing is sent. */
  fetchPriceOfToday?: (ticker: string, date: ISODate) => Promise<PriceOfToday | null>
}

/** Every active run on the ticker with a skipped row dated today, no close part and no cancel mark, whatever the skip reason; all read under the run lock. */
export async function waitingRuns(deps: IbWaitingSendDeps, ticker: string, today: ISODate, label: string): Promise<IbRunRow[]> {
  const { repos } = deps
  const runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(ticker))
  const waiting: IbRunRow[] = []
  for (const run of runs) {
    try {
      // Under the run lock: a pass reads its plan and writes the skipped row in one hold of it, so an event that commits between the two
      // is read here only after the row exists. The lock is let go before the orders are sent (that takes it itself).
      const isWaiting = await withRunLock(run.id, async () => {
        if (closeFixedOf(await dayStateOf(repos, run.id, today))) return false
        // Whatever rows came after the skip, the day was skipped.
        return (await repos.ibDayLogRepo.latestForDate(run.id, today, ['skipped'])) !== null
      })
      if (isWaiting) waiting.push(run)
    } catch (e) {
      console.error(`ib orders after ${label} failed:`, { runId: run.id }, String(e))
    }
  }
  return waiting
}

/** The runs no calendar entry and no closed answer (`closedForRun`) blocks: a run still blocked stores no reference price and is sent nothing. */
async function unblocked(deps: IbWaitingSendDeps, runs: readonly IbRunRow[], day: ISODate, label: string): Promise<IbRunRow[]> {
  const free: IbRunRow[] = []
  for (const run of runs) {
    try {
      if (!(await closedForRun(deps.repos, run.id, day)) && (await expectedSplitNow(run, deps.repos, day)) === null) free.push(run)
    } catch (e) {
      console.error(`ib orders after ${label} failed:`, { runId: run.id }, String(e))
    }
  }
  return free
}

/** Fixes the run's day and sends its message; false when this call did not fix it. */
async function sendDay(
  runId: number, day: ISODate, read: IbPlanDeps & { repos: IbWaitingSendDeps['repos'] }, lang: LangSource, notify: BroadcastDeps<number>,
): Promise<boolean> {
  // The closed answer is asked again right before the write: a pass may have had it while the price was fetched.
  const fixed = await fixDay(runId, day, () => langOf(lang), read, () => closedForRun(read.repos, runId, day))
  if (fixed.outcome !== 'fixed') return false
  try {
    await sendIbOrdersFrom(read.repos.ibDayLogRepo, runId, fixed, () => ({ deps: notify, plan: fixed.plan, lang: fixed.lang }))
  } finally {
    fixed.turn.done()
  }
  return true
}

/**
 * The one sender of every event that unblocks a run a morning skipped: a recorded split, a calendar read that finds an entry gone, a
 * dismissal. Fixes the day and sends the orders of every active IB run on the ticker that has a skipped row dated today, no close part and no
 * cancel mark (whatever the skip reason; all read under the run lock), plus `also` (the runs the caller released), each once, that no calendar entry blocks any
 * more (`expectedSplitNow`), through `fixDay`, which writes the day's parts and `morning` row and lifts its day hold.
 * On a day the outside calendar called closed, only a run marked "The market is open" (`closedForRun`).
 * Nothing when the order day (`orderDay`) is not today or the day's real close (`sessionCloseOf`) has passed: the orders are left to
 * the next morning's job and one line says so; that guard runs once there is a run to send. Nothing either while a split of the ticker
 * is pending (the stored prices are on the old basis), and then no reference price is stored.
 * Today's reference price is stored first when it is not (once for the ticker): the provider's price of today, else the day's newest
 * finished pre-market or regular candle, never the last close; with neither nothing is sent (one line says so): the day waits for a price. When this
 * call's own insert stored it, the ticker's runs are first served with it (`serveStoredPrice`): a jump holds them, these included.
 * A failure there is logged and these runs are sent all the same.
 * A run fixed since is left alone, so a second call sends nothing. `only` limits the runs looked at. Each run's lock is taken here, never held by the caller.
 * `label` names the caller in the log lines (`a recorded split`, `a calendar read`, `a dismissal`). Answers the ids of those runs sent. Never rejects.
 */
export async function sendWaitingOrders(
  deps: IbWaitingSendDeps, ticker: string, also: readonly IbRunRow[] = [], label = 'an unblocking event', only?: ReadonlySet<number>,
): Promise<Set<number>> {
  const sent = new Set<number>()
  try {
    const { repos } = deps
    const { now, clock } = ibNowOf(deps)
    const waiting = await waitingRuns(deps, ticker, now.today, label)
    const candidates = [...waiting, ...also.filter((r) => !waiting.some((w) => w.id === r.id))].filter((r) => only === undefined || only.has(r.id))
    const runs = await unblocked(deps, candidates, now.today, label)
    if (runs.length === 0) return sent
    // The event came before the close of the day the runs were skipped. After it the order day is tomorrow's: storing its reference price
    // now would take the place of the price the 04:30 job stores, and its orders would go out the evening before.
    const day = orderDay(now)
    if (day !== now.today || now.time >= sessionCloseOf(now.today)) {
      console.log("ib waiting orders: the day's close has passed or the order day is not today, the orders are left to the morning job:", { ticker: normTicker(ticker), today: now.today, time: now.time, orderDay: day })
      return sent
    }
    if ((await repos.priceSplitPendingRepo.list(ticker)).length > 0) {
      console.log(`ib orders after ${label}: a split of the ticker is pending, nothing is sent:`, { ticker: normTicker(ticker) })
      return sent
    }
    const ref = await storeReference({ repos, fetchPriceOfToday: deps.fetchPriceOfToday, at: now.at }, ticker, day)
    if (ref === null) {
      console.log(`ib orders after ${label}: no price of today, nothing is sent:`, { ticker: normTicker(ticker), day })
      return sent
    }
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }
    if (ref.storedNow) {
      try {
        const env = { repos, today: deps.today, now: deps.now, notify, lang: langOf(deps.lang) }
        await serveStoredPrice(env, ticker, await repos.ibRunRepo.list())
      } catch (e) {
        console.error(`ib orders after ${label} failed:`, normTicker(ticker), String(e))
      }
    }
    for (const run of runs) {
      try {
        if (!(await sendDay(run.id, day, { repos, now, clock }, deps.lang, notify))) continue
        sent.add(run.id)
        console.log(`ib orders sent after ${label}:`, { runId: run.id, ticker: normTicker(ticker) })
      } catch (e) {
        console.error(`ib orders after ${label} failed:`, { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error(`ib orders after ${label} failed:`, normTicker(ticker), String(e))
  }
  return sent
}
