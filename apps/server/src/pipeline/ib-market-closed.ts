import type { ISODate } from '@st/calendar'
import { buildIbMarketOpenKeyboard } from '@st/telegram'
import { langOf, t } from '@st/telegram/i18n'
import { noteClosedAnswer } from '../domain/ib/closed-answer'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { DayDeps } from './day'
import { noticeOnce } from './ib-morning-state'
import { notifyDay } from './notify'

/** What a closed answer tells: the text (for runs none of which has orders out, or for some), and the runs that get a button. */
export interface IbClosedTell { key: 'ib-market-closed' | 'ib-market-closed-some'; waiting: readonly IbRunRow[] }

/**
 * Asks the shared cross-check about `today`: true only when the outside calendar says the market is closed (`remoteOpen === false`); an error,
 * an unreadable or an agreeing answer never holds. A throw is logged and counts as open. A real answer is noted at once (`noteClosedAnswer`),
 * before the message and before any run is served. On a closed answer the owner is told once a day what `tell` answers, with one
 * "The market is open" button for each waiting run, unless it answers null (no IB run to serve, or every unmarked listed run already served
 * today: the 07:30 morning's `warn-conflict` tells the owner).
 */
export async function marketClosedToday(deps: DayDeps, today: ISODate, tell: () => Promise<IbClosedTell | null>): Promise<boolean> {
  let remoteOpen: boolean | undefined
  try {
    remoteOpen = (await deps.crossCheck(today)).remoteOpen
  } catch (e) {
    console.error('ib morning cross-check failed:', String(e))
    return false
  }
  if (remoteOpen === true) noteClosedAnswer(deps.repos, null)
  if (remoteOpen !== false) return false
  noteClosedAnswer(deps.repos, today)
  const told = await tell()
  if (told !== null && noticeOnce(deps.repos, `market-closed|${today}`, today)) {
    const lang = langOf(deps.digestLang)
    const text = t(told.key, lang, { date: today })
    const buttons = told.waiting.map((r) => ({ runId: r.id, label: t('ib-btn-market-open', lang, { name: r.name }) }))
    await notifyDay(deps, null, buttons.length === 0 ? text : { record: text, send: [text], extra: { reply_markup: buildIbMarketOpenKeyboard(buttons, today) } }, 'ib-market-closed')
  }
  return true
}
