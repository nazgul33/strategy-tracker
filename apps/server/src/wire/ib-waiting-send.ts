import type { ISODate } from '@st/core'
import { langOf, type LangSource } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { closedForRun } from '../domain/ib/closed-answer'
import { closeFixedOf, dayStateOf } from '../domain/ib/day-plan'
import { expectedSplitNow } from '../domain/ib/expected-split'
import { fixDay, type IbFixDeps } from '../domain/ib/fix-day'
import { ibNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { sessionCloseOf } from '../domain/ib/session-close'
import { withRunLock } from '../domain/run-lock'
import type { SplitPauseDeps } from '../domain/split-pause-types'
import type { BroadcastDeps } from './broadcast'
import { sendIbOrdersFrom } from './ib-orders'
import { testJumpNow } from './split-jump'

/** The split pause's deps: the orders go to its chats, and the price look reads its price of today (`testJumpNow`). */
export type IbWaitingSendDeps = SplitPauseDeps

/**
 * Every active run on the ticker whose day's close orders are not fixed (`closeFixedOf`) and that has a skipped or paused row dated today,
 * whatever the skip reason, or a voided day that may be fixed again, whatever its rows; all read under the run lock.
 */
export async function waitingRuns(deps: IbWaitingSendDeps, ticker: string, today: ISODate, label: string): Promise<IbRunRow[]> {
  const { repos } = deps
  const runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(ticker))
  const waiting: IbRunRow[] = []
  for (const run of runs) {
    try {
      // Under the run lock: a pass reads its plan and writes the skipped row in one hold of it, so an event that commits between the two
      // is read here only after the row exists. The lock is let go before the orders are sent (that takes it itself).
      const isWaiting = await withRunLock(run.id, async () => {
        const state = await dayStateOf(repos, run.id, today, ibNowOf(deps).now.time)
        if (closeFixedOf(state)) return false
        if (state.cancelled) return true
        // Whatever rows came after the skip or the pause, the day was skipped.
        return (await repos.ibDayLogRepo.latestForDate(run.id, today, ['skipped', 'paused'])) !== null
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
  runId: number, day: ISODate, read: IbFixDeps & { repos: IbWaitingSendDeps['repos'] }, lang: LangSource, notify: BroadcastDeps<number>,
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
 * The one sender of every event that unblocks a run a morning skipped or found paused: a recorded split, a calendar read that finds an entry
 * gone, a dismissal, an answer. Sends the orders (`sendIbDays`) of every active IB run on the ticker that waits (`waitingRuns`). `only` limits
 * the runs looked at.
 * `label` names the caller in the log lines (`a recorded split`, `a calendar read`, `a dismissal`). Answers the ids of those runs sent. Never rejects.
 */
export async function sendWaitingOrders(
  deps: IbWaitingSendDeps, ticker: string, label = 'an unblocking event', only?: ReadonlySet<number>,
): Promise<Set<number>> {
  try {
    const waiting = await waitingRuns(deps, ticker, ibNowOf(deps).now.today, label)
    return await sendIbDays(deps, ticker, waiting.filter((r) => only === undefined || only.has(r.id)), label)
  } catch (e) {
    console.error(`ib orders after ${label} failed:`, normTicker(ticker), String(e))
    return new Set()
  }
}

/**
 * Fixes the day and sends the orders of each run of `candidates` that no calendar entry and no closed answer blocks (`expectedSplitNow`,
 * `closedForRun`), through `fixDay`, which writes the day's parts and `morning` row and lifts its day hold. A run fixed since is left alone,
 * so a second call sends nothing.
 * Nothing when the order day (`orderDay`) is not today or the day's real close (`sessionCloseOf`) has passed: the orders are left to
 * the next morning's job and one line says so; that guard runs once there is a run to send. Nothing either while a split of the ticker
 * is pending (the stored prices are on the old basis), and then no reference price is stored.
 * Then the price is looked at (`testJumpNow`): it stores today's reference price when the day has none (the provider's price of today, else the
 * day's newest finished pre-market or regular candle, never the last close) and pauses the runs a split stops, which are then not sent. With no
 * stored price nothing is sent (one line says so): the day waits for a price.
 * Each run's lock is taken here, never held by the caller. Answers the ids sent. A run that fails is logged and the others go on.
 */
export async function sendIbDays(deps: IbWaitingSendDeps, ticker: string, candidates: readonly IbRunRow[], label: string): Promise<Set<number>> {
  const sent = new Set<number>()
  const { repos } = deps
  const { now } = ibNowOf(deps)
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
  await testJumpNow(deps, ticker)
  if ((await repos.ibRefPriceRepo.get(normTicker(ticker), day)) === null) {
    console.log(`ib orders after ${label}: no price of today, nothing is sent:`, { ticker: normTicker(ticker), day })
    return sent
  }
  const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }
  for (const run of runs) {
    try {
      // The price request and the sends before this one take time: a list stored after the close would be assumed filled that evening.
      const read = ibNowOf(deps)
      if (read.now.time >= sessionCloseOf(day)) {
        console.log(`ib orders after ${label}: the day's close has passed, nothing is sent:`, { runId: run.id, day, time: read.now.time })
        continue
      }
      if (!(await sendDay(run.id, day, { repos, ...read }, deps.lang, notify))) continue
      sent.add(run.id)
      console.log(`ib orders sent after ${label}:`, { runId: run.id, ticker: normTicker(ticker) })
    } catch (e) {
      console.error(`ib orders after ${label} failed:`, { runId: run.id }, String(e))
    }
  }
  return sent
}
