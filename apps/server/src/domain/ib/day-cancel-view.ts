import { listsToCancel, outOrdersOf, partsUnreadable } from '../orders-out'
import { ibFillsOfToday } from '../today-fills'
import { storedDaysOf } from './day-plan'
import { againHead } from './fix-day'
import { orderDay, type NyNow } from './order-day'
import type { IbRepos, IbRunRow } from './repo-types'
import type { IbDayCancelView } from './view-types'

type Repos = Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo' | 'ibDayLogRepo' | 'ibFillRepo' | 'ibPendingRepo'>

/**
 * What the run page says of today's voided lists (a split, or his own pause): on a day with its cancel mark, what is still to be cancelled; once a new list
 * stands, what it replaces, as the head of its message says it (`againHead`). Null when no list was voided, and when today is not the order day.
 * Call under the run lock.
 */
export async function dayCancelView(repos: Repos, run: Pick<IbRunRow, 'id' | 'ticker'>, now: NyNow): Promise<IbDayCancelView | null> {
  const day = orderDay(now)
  if (day !== now.today) return null
  const lists = await listsToCancel(repos, run.id, day)
  if (lists.length === 0) return null
  const [mark, live, fills] = await Promise.all([
    repos.ibDayCancelRepo.get(run.id, day), repos.ibDayPlanRepo.full(run.id, day), ibFillsOfToday(repos, run.id, day),
  ])
  const fillToday = fills.length > 0
  if (mark !== null) {
    const unreadable = partsUnreadable(lists.flat())
    return { orders: unreadable ? [] : outOrdersOf(lists), unreadable, replacesAt: null, same: false, fillToday }
  }
  const head = againHead(run, lists, storedDaysOf(live)[0]?.orders ?? [])
  return { orders: head.same ? [] : head.voided ?? [], unreadable: head.voided === null, replacesAt: head.replacesAt, same: head.same, fillToday }
}
