import type { ISODate } from '@st/core'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { renderIbDayCancelled, type IbSplitHoldSent } from '@st/telegram/ib'
import { langOf } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { markCancelledLocked, type IbCancelLogged } from '../domain/ib/cancel-day'
import { orderDayPlan } from '../domain/ib/day-change'
import { differsFrom, storedDaysOf } from '../domain/ib/day-plan'
import { ibNowOf, orderDay } from '../domain/ib/order-day'
import type { IbDayLogRepo, IbDelivery, IbRepos, IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import { cycleAssumes } from '../domain/ib/split-cycles-rule'
import { etTime } from '../domain/ny-time'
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

// The cancels and jump holds whose writes failed, by the repositories they were for. In memory: a restart forgets them.
const owed = new WeakMap<object, Map<string, { day: ISODate; again: () => Promise<unknown> }>>()

/** Keeps a failed step for the next pass of `day` (`repeatOwedCancels`), once per `key`. `again` must not throw, and owes itself when it fails. */
export function oweCancel(repos: Pick<IbRepos, 'ibDayCancelRepo'>, key: string, day: ISODate, again: () => Promise<unknown>): void {
  const mine = owed.get(repos.ibDayCancelRepo) ?? new Map()
  owed.set(repos.ibDayCancelRepo, mine.set(key, { day, again }))
}

/** A pass's first step: does again, one after the other, what a failed write left undone today; the steps of an earlier day are dropped. */
export async function repeatOwedCancels(repos: Pick<IbRepos, 'ibDayCancelRepo'>, today: ISODate): Promise<void> {
  const due = [...(owed.get(repos.ibDayCancelRepo)?.values() ?? [])].filter((o) => o.day === today)
  owed.delete(repos.ibDayCancelRepo)
  for (const step of due) await step.again()
}

const linesOf = (orders: readonly IbOrder[] | null | undefined) => orders?.map((o) => ({ ...o, remarks: [...o.remarks] })) ?? null

/**
 * What a hold message says of the orders out for `day`, from the stored parts: the New York time of the newest part and the orders (null: they
 * cannot be read). Undefined with no part, and for a day fixed with no orders.
 */
async function ordersOut(repos: Pick<IbRepos, 'ibDayPlanRepo'>, runId: number, day: ISODate): Promise<IbSplitHoldSent | undefined> {
  const [stored] = storedDaysOf(await repos.ibDayPlanRepo.forDates(runId, [day]))
  if (stored === undefined || stored.orders?.length === 0) return undefined
  const fixedAt = Math.max(stored.limit?.fixedAt ?? 0, stored.close?.fixedAt ?? 0)
  return { time: etTime(new Date(fixedAt * 1000)), orders: linesOf(stored.orders) }
}

/** The day's cancel message: the head names the mark's cause (a jump for a run held for a suspected split) and every sent order follows. */
async function cancelText(deps: IbAfterWriteDeps, run: IbRunRow, day: ISODate): Promise<string> {
  const { repos } = deps
  const mark = await repos.ibDayCancelRepo.get(run.id, day)
  const by = run.holdReason === 'split-suspected' ? { cause: 'jump' as const } : mark!.by
  const [stored] = storedDaysOf(await repos.ibDayPlanRepo.forDates(run.id, [day]))
  return renderIbDayCancelled({ name: run.name, ticker: run.ticker, date: day, by, orders: linesOf(stored?.orders) }, langOf(deps.lang))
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
 * Sends a hold message, handing `send` the orders out for the day (`ordersOut`). With a cancel logged that has a message to tell, it goes in
 * the row's turn and the row's delivery is this message's when it lists orders to cancel, else `none`, so that the next pass sends the cancel
 * message.
 */
export async function sendHoldMessage(
  hold: { repos: Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayLogRepo'>; allowedChats: number; runId: number; day: ISODate },
  logged: IbCancelLogged | null, send: (sent: IbSplitHoldSent | undefined) => Promise<NoticeResult>,
): Promise<void> {
  const { repos, runId, day } = hold
  const turn = logged?.turn
  if (!logged || !turn) {
    await send(await ordersOut(repos, runId, day))
    return
  }
  let delivery: IbDelivery = 'none'
  try {
    await turn.wait()
    const sent = await ordersOut(repos, runId, day)
    const res = await send(sent)
    if (sent !== undefined) delivery = deliveryOf(hold.allowedChats, res)
  } finally {
    turn.done()
    await writeDelivery(repos.ibDayLogRepo, logged.logId, delivery)
  }
}

/**
 * A marked day whose cancel message is not told: one that reached no chat is sent again, on the same row; a mark with no `cancelled` row gets
 * the row now and its message. Told ones answer `nothing`.
 */
export async function cancelAgain(deps: IbAfterWriteDeps, run: IbRunRow, day: ISODate): Promise<'sent' | 'failed' | 'nothing'> {
  const { repos } = deps
  const claimed = await withRunLock(run.id, async () => {
    const row = await repos.ibDayLogRepo.latestForDate(run.id, day, ['cancelled'])
    if (row !== null && row.delivery !== 'none') return null
    const current = (await repos.ibRunRepo.get(run.id)) ?? run
    if (row === null) {
      const mark = await repos.ibDayCancelRepo.get(run.id, day)
      const logged = mark === null ? null : await markCancelledLocked(repos, run.id, day, mark.by)
      if (logged === null) return null
      console.log('ib cancel mark had no cancelled row, written now:', { runId: run.id, day })
      return { run: current, logged }
    }
    await repos.ibDayLogRepo.setDelivery(row.id, 'pending')
    return { run: current, logged: { logId: row.id, day, turn: takeSendTurn(repos.ibDayLogRepo, run.id) } }
  })
  if (claimed === null) return 'nothing'
  const delivery = await sendDayCancelled(deps, claimed.run, claimed.logged)
  return delivery === null ? 'nothing' : delivery === 'none' ? 'failed' : 'sent'
}

/** Call under the run lock: marks the order day cancelled when the split changes it (`cancelForSplit`); null when it does not. */
async function cancelLocked(id: number, effectiveOn: ISODate, day: ISODate, read: IbPlanDeps) {
  const { repos } = read
  const run = await repos.ibRunRepo.get(id)
  if (!run || run.status !== 'active' || !cycleAssumes(await repos.ibCycleRepo.latest(id), effectiveOn)) return null
  if ((await repos.ibDayCancelRepo.get(id, day)) !== null) return null
  const [stored] = storedDaysOf(await repos.ibDayPlanRepo.forDates(id, [day]))
  if (stored === undefined) return null
  const { cycle, plan } = await orderDayPlan(run, read)
  if (plan.blocked === null && differsFrom(stored, plan, cycle.seq).length === 0) return null
  const logged = await markCancelledLocked(repos, id, day, { cause: 'split', splitOn: effectiveOn })
  return logged === null ? null : { run, logged }
}

/**
 * After a split of `split.effectiveOn` was recorded, amended, entered or removed: every active run on the ticker whose latest cycle assumes a
 * split of that day, with orders fixed for today that the books no longer give (the plan is blocked, or differs from the parts), has its day
 * cancelled and is told to cancel at the broker. A split dated after the order day, and a day whose close has passed, cancel nothing.
 * Each run's lock is taken here and let go before its message is sent. `label` names the caller in the log lines. Answers the ids cancelled.
 * Never throws; a run that goes wrong is logged, the others go on, and the next pass calls this again (`oweCancel`).
 */
export async function cancelForSplit(
  deps: IbAfterWriteDeps, split: { ticker: string; effectiveOn: ISODate }, label: string,
): Promise<Set<number>> {
  const cancelled = new Set<number>()
  const owe = () => oweCancel(deps.repos, `split|${normTicker(split.ticker)}|${split.effectiveOn}`, deps.today(), () => cancelForSplit(deps, split, label))
  try {
    const { repos } = deps
    const { now, clock } = ibNowOf(deps)
    const day = orderDay(now)
    if (day !== now.today || split.effectiveOn > day) return cancelled
    const runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(split.ticker))
    for (const { id } of runs) {
      try {
        const found = await withRunLock(id, () => cancelLocked(id, split.effectiveOn, day, { repos, now, clock }))
        if (found === null) continue
        cancelled.add(id)
        console.log(`ib day cancelled after ${label}:`, { runId: id, ticker: normTicker(split.ticker), day })
        await sendDayCancelled(deps, found.run, found.logged)
      } catch (e) {
        console.error(`ib day not cancelled after ${label}:`, { runId: id }, String(e))
        owe()
      }
    }
  } catch (e) {
    console.error(`ib days not cancelled after ${label}:`, normTicker(split.ticker), String(e))
    owe()
  }
  return cancelled
}
