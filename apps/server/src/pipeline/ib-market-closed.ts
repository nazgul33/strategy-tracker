import type { ISODate } from '@st/calendar'
import { langOf, t } from '@st/telegram/i18n'
import type { DayDeps } from './day'
import { noticeOnce } from './ib-morning-state'
import { notifyDay } from './notify'

/** The text of a closed answer: for runs none of which was served today, or for some served and some not. */
export type IbClosedTell = 'ib-market-closed' | 'ib-market-closed-some'

/**
 * Asks the shared cross-check about `today`: true only when the outside calendar says the market is closed (`remoteOpen === false`); an error,
 * an unreadable or an agreeing answer never holds. A throw is logged and counts as open. On a closed answer the owner is told once a day
 * (`tell`: `ib-market-closed`, or `ib-market-closed-some` when some listed run was served today), unless `tell` is null (no IB run to serve, or every
 * listed run already served today: the 07:30 morning's `warn-conflict` tells the owner).
 */
export async function marketClosedToday(deps: DayDeps, today: ISODate, tell: IbClosedTell | null): Promise<boolean> {
  let remoteOpen: boolean | undefined
  try {
    remoteOpen = (await deps.crossCheck(today)).remoteOpen
  } catch (e) {
    console.error('ib morning cross-check failed:', String(e))
    return false
  }
  if (remoteOpen !== false) return false
  if (tell !== null && noticeOnce(deps.repos, `market-closed|${today}`, today)) {
    await notifyDay(deps, null, t(tell, langOf(deps.digestLang), { date: today }), 'ib-market-closed')
  }
  return true
}
