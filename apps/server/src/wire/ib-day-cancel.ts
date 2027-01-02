import type { ISODate } from '@st/core'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { renderIbDayCancelled } from '@st/telegram/ib'
import { langOf } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { cancelUntold, claimCancelLocked, markCancelledLocked, type IbCancelLogged } from '../domain/ib/cancel-day'
import { orderDayPlan } from '../domain/ib/day-change'
import { differsFrom, storedDaysOf, type IbStoredDay } from '../domain/ib/day-plan'
import { ibNowOf, orderDay } from '../domain/ib/order-day'
import type { IbDayLogRepo, IbDelivery, IbRepos, IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import { cycleAssumes } from '../domain/ib/split-cycles-rule'
import { listsToCancel, mergedOrders } from '../domain/orders-out'
import { near } from '../domain/split-calendar'
import { withRunLock } from '../domain/run-lock'
import { takeSendTurn } from '../domain/send-turns'
import type { IbAfterWriteDeps } from './ib-after-write'
import { broadcastNotice, type NoticeResult } from './broadcast'
import { deliveryOf } from './ib-orders'

async function writeDelivery(dayLogs: Pick<IbDayLogRepo, 'setDelivery'>, logId: number, delivery: IbDelivery): Promise<void> {
  try {
    await dayLogs.setDelivery(logId, delivery)
  } catch (e) {
    console.error('ib cancel delivery not written:', { logId, delivery }, String(e))
  }
}

const linesOf = (orders: readonly IbOrder[] | null | undefined) => orders?.map((o) => ({ ...o, remarks: [...o.remarks] })) ?? null

/** Whether the day has orders to cancel: ones that are not none, or that cannot be read (the message then says to cancel every open order). */
async function hasOrdersOut(repos: Pick<IbRepos, 'ibDayPlanRepo'>, runId: number, day: ISODate): Promise<boolean> {
  const [stored] = storedDaysOf(await repos.ibDayPlanRepo.forDates(runId, [day]))
  return stored !== undefined && stored.orders?.length !== 0
}

/** The day's cancel message: the head names the mark's cause (a jump when the mark's split event is a jump or missing closes) and the orders of `listsToCancel` follow. */
async function cancelText(deps: IbAfterWriteDeps, run: IbRunRow, day: ISODate): Promise<string> {
  const { repos } = deps
  const mark = await repos.ibDayCancelRepo.get(run.id, day)
  const splitOn = mark!.by.cause === 'split' ? mark!.by.splitOn : null
  const events = splitOn === null ? [] : await repos.splitEventRepo.listForRun(run.id)
  const jumped = events.some((e) => near(e.effectiveOn, splitOn!) && (e.found === 'jump' || e.found === 'missing'))
  const by = jumped ? { cause: 'jump' as const } : mark!.by
  const lists = (await listsToCancel(repos, run.id, day)).map((parts) => storedDaysOf(parts)[0]!.orders)
  const orders = lists.every((list) => list !== null) ? mergedOrders(lists) : null
  return renderIbDayCancelled({ name: run.name, ticker: run.ticker, date: day, by, orders: linesOf(orders) }, langOf(deps.lang))
}

/**
 * Sends a logged cancel's message in its turn and writes the row's delivery, `none` when the build or the send threw. Null, and nothing sent or
 * written, for a cancel with nothing to tell. Never throws.
 */
export async function sendDayCancelled(deps: IbAfterWriteDeps, run: IbRunRow, logged: IbCancelLogged): Promise<IbDelivery | null> {
  const { turn } = logged
  if (turn === null) return null
  let delivery: IbDelivery = 'none'
  try {
    const text = await cancelText(deps, run, logged.day)
    await turn.wait()
    const res = await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
      run.id, text, { kind: 'ib-day-cancelled' },
    )
    delivery = deliveryOf(deps.allowedChatIds.length, res)
  } catch (e) {
    console.error('ib cancel message failed:', { runId: run.id, logId: logged.logId }, String(e))
  } finally {
    turn.done()
  }
  await writeDelivery(deps.repos.ibDayLogRepo, logged.logId, delivery)
  return delivery
}

/**
 * Sends a split pause's message (`send`). With a cancel logged that has a message to tell, it goes in the row's turn and the row's delivery is
 * this message's when the day has orders to list (`hasOrdersOut`), else `none`, so that the next pass sends the cancel message.
 */
export async function sendHoldMessage(
  hold: { repos: Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayLogRepo'>; allowedChats: number; runId: number; day: ISODate },
  logged: IbCancelLogged | null, send: () => Promise<NoticeResult>,
): Promise<void> {
  const { repos, runId, day } = hold
  const turn = logged?.turn
  if (!logged || !turn) {
    await send()
    return
  }
  let delivery: IbDelivery = 'none'
  try {
    await turn.wait()
    // The run is paused already: a message is better than none when the parts cannot be read.
    const out = await hasOrdersOut(repos, runId, day).catch((e: unknown) => {
      console.error('ib split message: the orders out could not be read:', { runId, day }, String(e))
      return false
    })
    const res = await send()
    if (out) delivery = deliveryOf(hold.allowedChats, res)
  } finally {
    turn.done()
    await writeDelivery(repos.ibDayLogRepo, logged.logId, delivery)
  }
}

/** Whether the split that voided the day still owes its pause message: that message lists the orders, so it is the day's cancel message. */
async function pauseMessageOwed(repos: IbAfterWriteDeps['repos'], runId: number, day: ISODate): Promise<boolean> {
  const mark = await repos.ibDayCancelRepo.get(runId, day)
  if (mark?.by.cause !== 'split') return false
  const { splitOn } = mark.by
  return (await repos.splitEventRepo.listForRun(runId)).some((e) => e.closedAt === null && e.toldAt === null && near(e.effectiveOn, splitOn))
}

/**
 * A marked day whose cancel message is not told (`cancelUntold`): it is sent again, on the same row; a mark with no `cancelled` row gets
 * the row now and its message. Told ones, one being sent, and one whose split's pause message is still owed (`pauseMessageOwed`) answer
 * `nothing`.
 */
export async function cancelAgain(deps: IbAfterWriteDeps, run: IbRunRow, day: ISODate): Promise<'sent' | 'failed' | 'nothing'> {
  const { repos } = deps
  const claimed = await withRunLock(run.id, async () => {
    const row = await repos.ibDayLogRepo.latestForDate(run.id, day, ['cancelled'])
    const at = ibNowOf(deps).clock()
    if (row !== null && !cancelUntold(repos, row, at)) return null
    if (await pauseMessageOwed(repos, run.id, day)) return null
    const current = (await repos.ibRunRepo.get(run.id)) ?? run
    if (row === null) {
      const mark = await repos.ibDayCancelRepo.get(run.id, day)
      const logged = mark === null ? null : await markCancelledLocked(repos, run.id, day, mark.by)
      if (logged === null) return null
      console.log('ib cancel mark had no cancelled row, written now:', { runId: run.id, day })
      return { run: current, logged }
    }
    await claimCancelLocked(repos, row.id, at)
    return { run: current, logged: { logId: row.id, day, turn: takeSendTurn(repos.ibDayLogRepo, run.id) } }
  })
  if (claimed === null) return 'nothing'
  const delivery = await sendDayCancelled(deps, claimed.run, claimed.logged)
  return delivery === null ? 'nothing' : delivery === 'none' ? 'failed' : 'sent'
}

/**
 * The order day's plan as it is now; with no stored price, as a split has dropped it (`dropOldTermsPrice`), on the price the day's orders were
 * made on, so that the drop alone does not count as a change.
 */
async function planToJudge(run: IbRunRow, day: IbStoredDay, read: IbPlanDeps) {
  const now = await orderDayPlan(run, read)
  const made = (day.close ?? day.limit)?.price
  if (now.plan.blocked !== 'no-price' || !made) return now
  // the source only words the price in a message, which this plan is never put into
  const source = made.source === 'regular' ? 'regular' as const : 'premarket' as const
  const ref = { ticker: run.ticker, tradeDate: day.tradeDate, price: made.price, source, pricedAt: made.at }
  return orderDayPlan(run, { ...read, repos: { ...read.repos, ibRefPriceRepo: { ...read.repos.ibRefPriceRepo, get: async () => ref } } })
}

/** Call under the run lock: marks the order day cancelled when the split changes it (`cancelForSplit`); null when it does not. */
async function cancelLocked(id: number, effectiveOn: ISODate, day: ISODate, read: IbPlanDeps) {
  const { repos } = read
  const run = await repos.ibRunRepo.get(id)
  if (!run || run.status !== 'active' || !cycleAssumes(await repos.ibCycleRepo.latest(id), effectiveOn)) return null
  if ((await repos.ibDayCancelRepo.get(id, day)) !== null) return null
  const [stored] = storedDaysOf(await repos.ibDayPlanRepo.forDates(id, [day]))
  if (stored === undefined) return null
  const { cycle, plan } = await planToJudge(run, stored, read)
  if (plan.blocked === null && differsFrom(stored, plan, cycle.seq).length === 0) return null
  const logged = await markCancelledLocked(repos, id, day, { cause: 'split', splitOn: effectiveOn })
  return logged === null ? null : { run, logged }
}

/**
 * After a split of `split.effectiveOn` was recorded, amended, entered or removed: every active run on the ticker whose latest cycle assumes a
 * split of that day, with orders fixed for today that the books no longer give (the plan is blocked, or differs from the parts), has its day
 * cancelled and is told to cancel at the broker. A split dated after the order day, and a day whose close has passed, cancel nothing.
 * Each run's lock is taken here and let go before its message is sent. `label` names the caller in the log lines; `onlyRun` limits it to
 * that run. Answers the ids cancelled.
 * Never throws; a run that goes wrong is logged, the others go on, and the next pass finds it again in the stored rows (`cancelDueDays`).
 */
export async function cancelForSplit(
  deps: IbAfterWriteDeps, split: { ticker: string; effectiveOn: ISODate }, label: string, onlyRun?: number,
): Promise<Set<number>> {
  const cancelled = new Set<number>()
  try {
    const { repos } = deps
    const { now, clock } = ibNowOf(deps)
    const day = orderDay(now)
    if (day !== now.today || split.effectiveOn > day) return cancelled
    const runs = (await repos.ibRunRepo.list())
      .filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(split.ticker) && (onlyRun === undefined || r.id === onlyRun))
    for (const { id } of runs) {
      try {
        const found = await withRunLock(id, () => cancelLocked(id, split.effectiveOn, day, { repos, now, clock }))
        if (found === null) continue
        cancelled.add(id)
        console.log(`ib day cancelled after ${label}:`, { runId: id, ticker: normTicker(split.ticker), day })
        await sendDayCancelled(deps, found.run, found.logged)
      } catch (e) {
        console.error(`ib day not cancelled after ${label}:`, { runId: id }, String(e))
      }
    }
  } catch (e) {
    console.error(`ib days not cancelled after ${label}:`, normTicker(split.ticker), String(e))
  }
  return cancelled
}
