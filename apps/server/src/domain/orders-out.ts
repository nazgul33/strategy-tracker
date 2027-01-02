import type { ISODate } from '@st/core'
import { vrBooks } from '@st/strategies/value-rebalancing'
import type { IbDayPartFull, IbRepos } from './ib/repo-types'
import { isSentKind, ordersOf } from './ib/sent-orders'
import type { OrderKind, OrderRecord } from './repo-types'
import type { SplitPauseRepos } from './split-pause-types'
import type { SplitPauseRun } from './split-open'
import type { OutOrder } from './today-answer'
import { vrSplitsOf } from './vr/split-read'
import { ladderOf, toEngineFill } from './vr/view'

const MR_KINDS: Record<OrderKind, Pick<OutOrder, 'side' | 'type'>> = {
  buy_loc: { side: 'buy', type: 'loc' }, sell_loc: { side: 'sell', type: 'loc' }, market_sell: { side: 'sell', type: 'market' },
  stop_sell: { side: 'sell', type: 'stop' },
}

const mrOrder = (o: OrderRecord): OutOrder => (
  { ...MR_KINDS[o.kind], shares: o.shares, price: MR_KINDS[o.kind].type === 'market' ? null : o.limitPrice, then: null }
)

async function mrOut(repos: SplitPauseRepos, runId: number, today: ISODate): Promise<OutOrder[]> {
  const todays = await repos.orderRepo.listForRun(runId, today)
  const open = todays.filter((o) => o.status === 'open')
  if (open.length > 0) return open.map(mrOrder)
  // Of two voidings in one day the newer one took the newer rows, maybe in other terms: only its rows are listed.
  const rows = new Set(todays.map((o) => o.id))
  const voidings = (await repos.splitEventRepo.listForRun(runId)).map((e) => e.voidedIds.filter((id) => rows.has(id))).filter((ids) => ids.length > 0)
  const newest = new Set(voidings.sort((a, b) => Math.max(...b) - Math.max(...a))[0])
  return todays.filter((o) => newest.has(o.id)).map(mrOrder)
}

async function vrOut(repos: SplitPauseRepos, runId: number, followedAnswerId?: number): Promise<OutOrder[]> {
  const [cycle, booked, moves, stored] = await Promise.all([
    repos.vrCycleRepo.latest(runId), repos.vrFillRepo.listForRun(runId), repos.vrCashRepo.listForRun(runId), repos.runSplitRepo.listForRun(runId),
  ])
  const followed = stored.find((a) => a.id === followedAnswerId)
  const answers = stored.filter((a) => a !== followed)
  // From the followed split's day on a fill counts in the new terms: it takes nothing from the ladder he placed before.
  const fills = followed ? booked.filter((f) => f.filledOn < followed.effectiveOn) : booked
  const { shares } = vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(answers))
  const ladder = ladderOf(cycle, shares, fills, answers)
  return (['buy', 'sell'] as const).flatMap((side) => ladder[side].map((r): OutOrder => ({ side, type: 'limit', shares: r.shares, price: r.price, then: null })))
}

/**
 * Of the lists a split voided for the day (the live parts while it has its cancel mark, and the voided ones), the parts of the one he was
 * last told to place: the newest whose messages did not all fail to reach a chat, else the newest. Empty with no such list.
 */
export async function voidedToldParts(
  repos: Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo' | 'ibDayLogRepo'>, runId: number, day: ISODate,
): Promise<IbDayPartFull[]> {
  const [mark, live, voided, rows] = await Promise.all([
    repos.ibDayCancelRepo.get(runId, day), repos.ibDayPlanRepo.full(runId, day), repos.ibDayPlanRepo.voidedParts(runId, day),
    repos.ibDayLogRepo.listForDate(runId, day),
  ])
  // newest voiding first, as `voidedParts` answers
  const lists: IbDayPartFull[][] = [...new Set(voided.map((p) => p.voided))].map((n) => voided.filter((p) => p.voided === n))
  if (mark !== null && live.length > 0) lists.unshift(live)
  const sent = rows.filter((r) => isSentKind(r.kind))
  // a list's messages are the sent rows from its fixing to the next list's
  let next = Infinity
  for (const parts of lists) {
    const from = Math.min(...parts.map((p) => p.fixedAt))
    const own = sent.filter((r) => r.at >= from && r.at < next)
    if (own.length === 0 || own.some((r) => r.delivery !== 'none')) return parts
    next = from
  }
  return lists[0] ?? []
}

/** Whether one of the parts cannot be read, so that their orders are not the whole list. */
export const partsUnreadable = (parts: readonly { ordersJson: string }[]): boolean => parts.some((p) => ordersOf(p.ordersJson) === null)

/** The readable orders of the parts. */
export const outOrdersOf = (parts: readonly { ordersJson: string }[]): OutOrder[] => parts.flatMap((p) => ordersOf(p.ordersJson) ?? [])
  .map((o): OutOrder => ({ side: o.side, type: o.type === 'moc' ? 'market' : o.type, shares: o.shares, price: o.price, then: null }))

/** The day's live parts, or, on a day with its cancel mark, `voidedToldParts`. */
async function ibParts(repos: SplitPauseRepos, runId: number, today: ISODate): Promise<{ ordersJson: string }[]> {
  return (await repos.ibDayCancelRepo.get(runId, today)) === null
    ? repos.ibDayPlanRepo.forDates(runId, [today]) : voidedToldParts(repos, runId, today)
}

/** Whether a part of those cannot be read, so that an IB run's list is not the whole of what he may have at the broker. */
export async function ibOrdersUnreadable(repos: SplitPauseRepos, runId: number, today: ISODate): Promise<boolean> {
  return partsUnreadable(await ibParts(repos, runId, today))
}

/**
 * What he may have at the broker for the run today: MR the open rows of today, or those the event voided; VR the open rungs; IB the day's
 * live parts, or, on a voided day, the list he was last told to place (`voidedToldParts`). `followedAnswerId` (VR): pass it ONLY for the split answer just stored by the act that calls; the ladder is
 * then read as it was before that answer, as he placed it. A later plain Resume passes none: the ladder already reflects older answers.
 */
export function ordersOutOf(repos: SplitPauseRepos, run: SplitPauseRun, today: ISODate, followedAnswerId?: number): Promise<OutOrder[]> {
  if (run.strategy === 'mr') return mrOut(repos, run.id, today)
  if (run.strategy === 'vr') return vrOut(repos, run.id, followedAnswerId)
  return ibParts(repos, run.id, today).then(outOrdersOf)
}
