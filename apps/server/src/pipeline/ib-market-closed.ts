import type { ISODate } from '@st/calendar'
import { langOf, t } from '@st/telegram/i18n'
import type { DayDeps } from './day'
import { noticeOnce } from './ib-morning-state'
import { notifyDay } from './notify'

/**
 * Asks the shared cross-check about `today`: true only when the outside calendar says the market is closed (`remoteOpen === false`); an error,
 * an unreadable or an agreeing answer never holds. A throw is logged and counts as open. On a closed answer the owner is told once a day
 * (`ib-market-closed`), unless `tell` is false (no IB run to serve, or every listed run already served today: the 07:30 morning's `warn-conflict` tells the owner).
 */
export async function marketClosedToday(deps: DayDeps, today: ISODate, tell: boolean): Promise<boolean> {
  let remoteOpen: boolean | undefined
  try {
    remoteOpen = (await deps.crossCheck(today)).remoteOpen
  } catch (e) {
    console.error('ib morning cross-check failed:', String(e))
    return false
  }
  if (remoteOpen !== false) return false
  if (tell && noticeOnce(deps.repos, `market-closed|${today}`, today)) {
    await notifyDay(deps, null, t('ib-market-closed', langOf(deps.digestLang), { date: today }), 'ib-market-closed')
  }
  return true
}
