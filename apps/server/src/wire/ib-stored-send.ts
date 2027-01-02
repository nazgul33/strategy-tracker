import { renderIbOrders } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { ordersViewOf, wire } from '../domain/ib/day-log'
import { latePrice } from '../domain/ib/late-price'
import { unionOrders } from '../domain/ib/day-plan'
import { dayDelivery } from '../domain/ib/delivery'
import { expectedSplitNow } from '../domain/ib/expected-split'
import { againHead, guardPending, liftDayHold, type IbFixDeps, type IbLoggedDay } from '../domain/ib/fix-day'
import { orderDay } from '../domain/ib/order-day'
import { orderDto } from '../domain/ib/order-wire'
import { planOfState } from '../domain/ib/plan-state'
import type { IbCycleRow, IbDayPartFull, IbRunRow } from '../domain/ib/repo-types'
import { resolveTenths } from '../domain/ib/reverse-change'
import { isSentKind, ordersOf } from '../domain/ib/sent-orders'
import type { IbPlanView } from '../domain/ib/view'
import { withRunLock } from '../domain/run-lock'
import { takeSendTurn } from '../domain/send-turns'
import { listsToCancel } from '../domain/orders-out'
import { openSplitFor } from '../domain/split-open'

interface StoredDay { cycle: IbCycleRow; plan: IbPlanView; newest: IbDayPartFull; parts: 'limit' | 'close' | 'both' }

/** The day as its parts hold it: the newest part's state with the union of the parts' orders. Null when it cannot be shown again. */
function storedDay(rows: readonly IbDayPartFull[], cycles: readonly IbCycleRow[]): StoredDay | null {
  const newest = [...rows].sort((a, b) => a.fixedAt - b.fixedAt || a.id - b.id).at(-1)!
  const limit = rows.find((r) => r.part === 'limit')
  const close = rows.find((r) => r.part === 'close')
  const limitOrders = limit ? ordersOf(limit.ordersJson) : []
  const closeOrders = close ? ordersOf(close.ordersJson) : []
  const cycle = cycles.find((c) => c.seq === newest.cycleSeq)
  if (limitOrders === null || closeOrders === null || cycle === undefined) return null
  const read = planOfState(newest.stateJson, unionOrders(limitOrders, closeOrders), newest.explainJson)
  // What `ordersViewOf` refuses: a day with no orders to show, and one with no price of the day to name (an old day sent on the last close).
  if (read === null || read.blocked !== null || read.lastClose === null || read.kind === 'held' || read.kind === 'cycle-ended') return null
  if (read.ref?.source !== 'premarket' && read.ref?.source !== 'regular') return null
  const plan = { ...read, reverseAboveTenths: read.reverseAboveTenths ?? resolveTenths(null, cycle.splits) }
  return { cycle, plan, newest, parts: limit && close ? 'both' : limit ? 'limit' : 'close' }
}

/**
 * Sends the order day's stored orders once more: a `resend` row with the parts there are, and the text of them in the language given. It plans
 * nothing and writes no part; the text of a day's second list starts with what it replaces, as when it was fixed. Null, and nothing written, for a run that is not active, a day with no part or with a cancel mark, and a day
 * whose parts cannot be read. With `undeliveredOnly` (the passes' retry) also null unless the day's newest message reached no chat, and while
 * a split of the ticker is pending or expected, or one stops the run (`openSplitFor`, its pause not written): orders a split is about to void are
 * not sent again unasked.
 * The answer carries the send turn (`takeSendTurn`), as `fixDay`'s does: the sender waits for it after the lock and marks it done.
 */
export function logStoredDay(run: IbRunRow, lang: Lang, deps: IbFixDeps, opts: { undeliveredOnly?: boolean } = {}): Promise<IbLoggedDay | null> {
  return withRunLock(run.id, async () => {
    const { repos } = deps
    const current = await repos.ibRunRepo.get(run.id)
    if (!current || current.status !== 'active') return null
    const day = orderDay(deps.now)
    if (await repos.ibDayCancelRepo.get(run.id, day)) return null
    const rows = await repos.ibDayPlanRepo.full(run.id, day)
    if (rows.length === 0) return null
    if (opts.undeliveredOnly === true) {
      if (!(await dayDelivery(repos, run.id, day)).retry) return null
      if ((await repos.priceSplitPendingRepo.list(current.ticker)).length > 0 || (await expectedSplitNow(current, repos, day)) !== null) return null
      if ((await openSplitFor(repos, { ...current, strategy: 'ib' }, day)).open !== null) return null
    }
    const stored = storedDay(rows, await repos.ibCycleRepo.listForRun(run.id))
    if (stored === null) {
      console.error('ib stored orders cannot be sent again:', { runId: run.id, day })
      return null
    }
    const { cycle, plan, newest } = stored
    const view = ordersViewOf(current, cycle, plan)
    const old = await listsToCancel(repos, run.id, day)
    const [corrections, priceSplits] = await Promise.all([repos.ibCorrectionRepo.listForRun(run.id), repos.priceSplitRepo.listForTicker(current.ticker)])
    const late = await latePrice(repos, run.id, day, plan.ref!.price, { corrections, priceSplits })
    const chunks = renderIbOrders({ ...view, late, ...(old.length === 0 ? {} : { again: againHead(current, old, plan.orders) }) }, lang)
    // The moment of the insert, never earlier than the day's newest sent row: rows of one day ascend in moment with their ids.
    const sent = (await repos.ibDayLogRepo.listForDate(run.id, day)).filter((r) => isSentKind(r.kind))
    const at = Math.max(deps.clock?.() ?? deps.now.at, ...sent.map((r) => r.at))
    const logId = await repos.ibDayLogRepo.insert({
      runId: run.id, tradeDate: day, kind: 'resend', stateJson: newest.stateJson, explainJson: newest.explainJson,
      ordersJson: wire(plan.orders.map(orderDto)), engineVersion: newest.engineVersion, at, parts: stored.parts, delivery: 'pending',
    })
    return guardPending(repos, logId, async () => {
      await liftDayHold(repos, run.id, day)
      return { logId, chunks, turn: takeSendTurn(repos.ibDayLogRepo, run.id), plan, lang }
    })
  })
}
