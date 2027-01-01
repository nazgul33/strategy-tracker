import type { ISODate } from '@st/calendar'
import { buildIbMarketOpenKeyboard } from '@st/telegram'
import { langOf, t } from '@st/telegram/i18n'
import { closedAnswer, noteClosedAnswer } from '../domain/ib/closed-answer'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { DayDeps } from './day'
import { noticeOnce } from './ib-morning-state'
import { notifyDay } from './notify'

/** What a closed answer tells: the text (for runs none of which has orders out, or for some), and the runs that get a button. */
export interface IbClosedTell { key: 'ib-market-closed' | 'ib-market-closed-some'; waiting: readonly IbRunRow[] }

/**
 * Asks the shared cross-check about `today`: true when the outside calendar says the market is closed (`remoteOpen === false`). A real answer is
 * noted at once (`noteClosedAnswer`), before the message and before any run is served. A failed ask (an error, an unreadable answer, or a throw,
 * which is logged) counts as open, unless a closed answer of today is noted already: then it still holds, and nothing is told. On a closed
 * answer the owner is told once a day what `tell` answers, with one "The market is open" button for each waiting run and, only with a button,
 * the sentence that says to press it (`ib-market-closed-press`), unless `tell` answers null (no IB run to serve, or every unmarked listed run
 * already served today: the 07:30 morning's `warn-conflict` tells the owner).
 */
export async function marketClosedToday(deps: DayDeps, today: ISODate, tell: () => Promise<IbClosedTell | null>): Promise<boolean> {
  let remoteOpen: boolean | undefined
  try {
    remoteOpen = (await deps.crossCheck(today)).remoteOpen
  } catch (e) {
    console.error('ib morning cross-check failed:', String(e))
  }
  if (remoteOpen === undefined) return closedAnswer(deps.repos) === today
  if (remoteOpen) {
    noteClosedAnswer(deps.repos, null)
    return false
  }
  noteClosedAnswer(deps.repos, today)
  const told = await tell()
  if (told !== null && noticeOnce(deps.repos, `market-closed|${today}`, today)) {
    const lang = langOf(deps.digestLang)
    const plain = t(told.key, lang, { date: today })
    const buttons = told.waiting.map((r) => ({ runId: r.id, label: t('ib-btn-market-open', lang, { name: r.name }) }))
    const text = `${plain} ${t('ib-market-closed-press', lang)}`
    await notifyDay(deps, null, buttons.length === 0 ? plain : { record: text, send: [text], extra: { reply_markup: buildIbMarketOpenKeyboard(buttons, today) } }, 'ib-market-closed')
  }
  return true
}
