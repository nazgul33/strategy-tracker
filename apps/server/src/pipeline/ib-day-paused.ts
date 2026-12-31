import type { ISODate } from '@st/calendar'
import { renderIbPausedDay, renderIbSplitHold } from '@st/telegram/ib'
import { langOf } from '@st/telegram/i18n'
import { dayDelivery } from '../domain/ib/delivery'
import { ibNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { IbSplitBlock } from '../domain/ib/split-block'
import { logPaused, pauseForJump } from '../domain/ib/split-hold'
import { withRunLock } from '../domain/run-lock'
import { sendHoldMessage } from '../wire/ib-day-cancel'
import { sendIbOrders } from '../wire/ib-orders'
import { logStoredDay } from '../wire/ib-stored-send'
import type { DayDeps } from './day'
import type { IbOutcome } from './ib-day-skip'
import { notifyDay } from './notify'

/**
 * A run whose orders went out today and whose newest orders message is a `morning` or `resend` row sent to no chat (`dayDelivery`): the day's
 * stored orders are logged as a `resend` row and sent again (`logStoredDay` with `undeliveredOnly`; nothing is written when it answers null).
 * `failed` when that send reaches no chat either, so that the next pass tries again.
 */
export async function sendAgain(deps: DayDeps, run: IbRunRow, today: ISODate): Promise<IbOutcome> {
  const { repos } = deps
  if (run.status !== 'active' || !(await dayDelivery(repos, run.id, today)).retry) return 'nothing'
  const lang = langOf(deps.digestLang)
  const fresh = await logStoredDay(run, lang, { repos, ...ibNowOf(deps) }, { undeliveredOnly: true })
  if (fresh === null) return 'nothing'
  try {
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }
    const { delivery } = await sendIbOrders(notify, repos.ibDayLogRepo, run.id, fresh, fresh.plan, lang)
    return delivery === 'none' ? 'failed' : 'sent'
  } finally {
    fresh.turn.done()
  }
}

/** A run whose plan is blocked by a pre-market jump: paused with a hold and the message, outside the run lock (`pauseForJump` takes it). */
export async function holdForJump(deps: DayDeps, id: number, today: ISODate, block: Extract<IbSplitBlock, { kind: 'jump' }>): Promise<IbOutcome> {
  const held = await pauseForJump(deps.repos, id, today, block)
  if (!held) return 'nothing'
  await sendHoldMessage({ repos: deps.repos, allowedChats: deps.allowedChatIds.length, runId: id, day: today }, held.logged, (sent) =>
    notifyDay(deps, id, renderIbSplitHold({ ...held.view, sent }, langOf(deps.digestLang)), 'ib-split'))
  return 'paused'
}

/**
 * One `paused` row per run and day, for a run the owner paused or that a hold covers. The call that writes the row, with assumed days open,
 * sends the paused line once the lock is released (`ib-paused`; it carries no orders and is not logged in `ib_day_logs`).
 */
export async function pausedDay(deps: DayDeps, id: number, today: ISODate): Promise<IbOutcome> {
  const { repos } = deps
  const line = await withRunLock(id, async () => {
    const run = await repos.ibRunRepo.get(id)
    if (!run || run.status !== 'paused') return null
    if (await repos.ibDayLogRepo.latestForDate(id, today, ['paused'])) return { days: 0, run }
    return { days: await logPaused(repos, run, today), run }
  })
  if (line === null) return 'nothing'
  if (line.days > 0) {
    await notifyDay(deps, id, renderIbPausedDay({ name: line.run.name, ticker: line.run.ticker, days: line.days }, langOf(deps.digestLang)), 'ib-paused')
  }
  return 'paused'
}
