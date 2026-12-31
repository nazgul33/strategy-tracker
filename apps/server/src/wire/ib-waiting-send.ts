import type { ISODate } from '@st/core'
import type { PriceOfToday } from '@st/market-data'
import { langOf, type LangSource } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { expectedSplitNow } from '../domain/ib/expected-split'
import { ibNowOf, orderDay } from '../domain/ib/order-day'
import { storeReference } from '../domain/ib/reference-price'
import type { IbDayLogRepo, IbRepos, IbRunRepo, IbRunRow } from '../domain/ib/repo-types'
import type { IbSendDeps } from '../domain/ib/resend'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { sessionCloseOf } from '../domain/ib/session-close'
import { withRunLock } from '../domain/run-lock'
import type { BroadcastDeps } from './broadcast'
import { sendChangedOrders } from './ib-orders'
import { serveStoredReference } from './ib-premarket'

export interface IbWaitingSendDeps {
  repos: IbSendDeps['repos'] & { ibRunRepo: Pick<IbRunRepo, 'list' | 'get' | 'updateStatus'>; ibDayLogRepo: Pick<IbDayLogRepo, 'latestForDate'> } & Pick<IbRepos, 'ibDayNoticeRepo'> & Pick<BroadcastDeps<number>, 'notificationRepo'>
  /** Where orders messages go. */
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: LangSource
  today: () => string
  now?: () => Date
  /** The 04:30 job's pre-market fetch; left out, only the day's stored 04:00 candle can give the day's reference price, and with none the orders go out provisional on the last close. */
  fetchPriceOfToday?: (ticker: string, date: ISODate) => Promise<PriceOfToday | null>
}

/** Every active run on the ticker with a skipped row dated today and no sent row today, whatever the skip reason; both rows are read under the run lock. */
async function waitingRuns(deps: IbWaitingSendDeps, ticker: string, today: ISODate, label: string): Promise<IbRunRow[]> {
  const { repos } = deps
  const runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(ticker))
  const waiting: IbRunRow[] = []
  for (const run of runs) {
    try {
      // Under the run lock: a pass reads its plan and writes the skipped row in one hold of it, so an event that commits between the two
      // is read here only after the row exists. The lock is let go before the orders are sent (that takes it itself).
      const isWaiting = await withRunLock(run.id, async () => {
        if (await repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) return false
        // Whatever rows came after the skip (a provisional one of the owner's resend, say), the day was skipped.
        return (await repos.ibDayLogRepo.latestForDate(run.id, today, ['skipped'])) !== null
      })
      if (isWaiting) waiting.push(run)
    } catch (e) {
      console.error(`ib orders after ${label} failed:`, { runId: run.id }, String(e))
    }
  }
  return waiting
}

/** The runs no calendar entry blocks any more: a run still blocked stores no reference price and is sent nothing. */
async function unblocked(deps: IbWaitingSendDeps, runs: readonly IbRunRow[], day: ISODate, label: string): Promise<IbRunRow[]> {
  const free: IbRunRow[] = []
  for (const run of runs) {
    try {
      if ((await expectedSplitNow(run, deps.repos, day)) === null) free.push(run)
    } catch (e) {
      console.error(`ib orders after ${label} failed:`, { runId: run.id }, String(e))
    }
  }
  return free
}

/**
 * The one sender of every event that unblocks a run a morning skipped: a recorded split, a calendar read that finds an entry gone, a
 * dismissal. Sends the orders of every active IB run on the ticker that has a skipped row dated today and no sent row today (whatever the
 * skip reason; both read under the run lock), plus `also` (the runs the caller released), each once, that no calendar entry blocks any
 * more (`expectedSplitNow`), through the path that sends changed orders after a settle (`sendChangedOrders`, provisional plans too, so
 * that the unblocking event makes provisional orders final). The send lifts the run's day hold (`resend` row).
 * Nothing when the order day (`orderDay`) is not today or the day's real close (`sessionCloseOf`) has passed: the orders are left to
 * the next morning's job and one line says so; that guard runs once there is a run to send. Nothing either while a split of the ticker
 * is pending (the stored prices are on the old basis: `resendIfChanged`), and then no reference price is stored.
 * Today's reference price is stored first when it is not (once for the ticker): the pre-market price, else the close of the day's stored
 * 04:00 candle, never the last close; with neither the orders go out provisional (one line says so). When this call's own insert stored
 * it, the ticker's runs are first served with it (`serveStoredReference`): a jump holds them, these included, and the others' provisional
 * orders are replaced before 09:30. A failure there is logged and these runs are sent all the same.
 * A run sent since is left alone, so a second call sends nothing. A run whose id is in `resendSame` (its released `premarket` hold told the owner to cancel the orders sent) is sent
 * the orders even when they equal the last sent ones (`evenIfSame`); the replace line is written only when they differ. Each run's lock is taken here, never held by the caller.
 * `label` names the caller in the log lines (`a recorded split`, `a calendar read`, `a dismissal`). Answers the ids of those runs sent (not
 * of the others whose orders were replaced). Never rejects.
 */
export async function sendWaitingOrders(
  deps: IbWaitingSendDeps, ticker: string, also: readonly IbRunRow[] = [], label = 'an unblocking event', resendSame: ReadonlySet<number> = new Set(),
): Promise<Set<number>> {
  const sent = new Set<number>()
  try {
    const { repos } = deps
    const { now, clock } = ibNowOf(deps)
    const waiting = await waitingRuns(deps, ticker, now.today, label)
    const candidates = [...waiting, ...also.filter((r) => !waiting.some((w) => w.id === r.id))]
    const runs = await unblocked(deps, candidates, now.today, label)
    if (runs.length === 0) return sent
    // The event came before the close of the day the runs were skipped. After it the order day is tomorrow's: storing its reference price
    // now would take the place of the pre-market price the 04:30 job stores, and its orders would go out the evening before.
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
    if (ref === null) console.log(`ib orders after ${label}: no price of today, the plan is provisional:`, { ticker: normTicker(ticker), day })
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }
    if (ref?.storedNow) {
      try {
        const env = { repos, today: deps.today, now: deps.now, notify, lang: langOf(deps.lang) }
        await serveStoredReference(env, ticker, await repos.ibRunRepo.list(), runs.map((r) => r.id))
      } catch (e) {
        console.error(`ib orders after ${label} failed:`, normTicker(ticker), String(e))
      }
    }
    for (const run of runs) {
      if ((await sendChangedOrders(run, langOf(deps.lang), { repos, now, clock, notify }, { sendProvisional: true, evenIfSame: resendSame.has(run.id) })) !== null) {
        sent.add(run.id)
        console.log(`ib orders sent after ${label}:`, { runId: run.id, ticker: normTicker(ticker) })
      }
    }
  } catch (e) {
    console.error(`ib orders after ${label} failed:`, normTicker(ticker), String(e))
  }
  return sent
}
