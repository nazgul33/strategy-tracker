import type { ISODate } from '@st/core'
import { langOf } from '@st/telegram/i18n'
import { cancelUntold, claimCancelLocked, type IbCancelLogged } from '../domain/ib/cancel-day'
import { ibNowOf, orderDay } from '../domain/ib/order-day'
import { withRunLock } from '../domain/run-lock'
import { takeSendTurn } from '../domain/send-turns'
import { pauseRunOf, type SplitPauseRun } from '../domain/split-open'
import type { SplitPauseDeps, TellSplit, TellWhat } from '../domain/split-pause-types'
import { broadcastNotice, type NoticeResult } from './broadcast'
import { sendHoldMessage } from './ib-day-cancel'
import { pauseMessage, type PauseMessage } from './split-hold-text'

type Ratio = { numerator: number; denominator: number } | null

/**
 * The day's cancel message that no cancel of this call stands for: its row is taken over, so that this message is the one that tells of it.
 * `held` when another sender has it: that one is left to finish, and the next pass tells.
 */
async function untoldCancel(deps: SplitPauseDeps, runId: number): Promise<IbCancelLogged | null | 'held'> {
  const { repos } = deps
  const { now, clock } = ibNowOf(deps)
  const day = now.today
  return withRunLock(runId, async () => {
    const row = await repos.ibDayLogRepo.latestForDate(runId, day, ['cancelled'])
    if (row === null) return null
    const at = clock()
    if (!cancelUntold(repos, row, at)) return row.delivery === 'pending' ? 'held' : null
    if ((await repos.ibDayCancelRepo.get(runId, day))?.by.cause !== 'split') return null
    await claimCancelLocked(repos, row.id, at)
    return { logId: row.id, day, turn: takeSendTurn(repos.ibDayLogRepo, runId) }
  })
}

/** Sends the message, for IB inside the turn of the day's cancel row, whose delivery becomes this message's. Null: nothing was sent. */
async function send(
  deps: SplitPauseDeps, run: SplitPauseRun, message: PauseMessage, cancelled: IbCancelLogged | null,
): Promise<NoticeResult | null> {
  const { repos } = deps
  const { text, keyboard } = message
  const notice = () => broadcastNotice(
    { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo },
    run.id, keyboard === undefined ? text : { record: text, send: [text], extra: { reply_markup: keyboard } }, { kind: 'split-pause' },
  )
  if (run.strategy !== 'ib') return notice()

  let logged = cancelled
  if (message.listFailed && logged?.turn) {
    // A message without the orders does not tell of the cancel: its row is left for the passes.
    logged.turn.done()
    await repos.ibDayLogRepo.setDelivery(logged.logId, 'none')
    logged = null
  } else if (logged === null && message.listed && !message.listFailed) {
    const untold = await untoldCancel(deps, run.id)
    if (untold === 'held') return null
    logged = untold
  }
  let result: NoticeResult | null = null
  await sendHoldMessage(
    { repos, allowedChats: deps.allowedChatIds.length, runId: run.id, day: logged?.day ?? orderDay(ibNowOf(deps).now) },
    logged, async () => (result = await notice()),
  )
  return result
}

async function tellInTurn(
  deps: SplitPauseDeps, runId: number, day: ISODate, what: TellWhat, cancelled: IbCancelLogged | null, ratioWas: Ratio,
): Promise<void> {
  const { repos } = deps
  const run = await pauseRunOf(repos, runId)
  if (run === null || run.status === 'closed') return
  const event = (await repos.splitEventRepo.listForRun(run.id)).find((e) => e.effectiveOn === day)
  if (event === undefined) return
  const asks = run.strategy !== 'ib'
  let questionOnly = false
  if (what === 'pause') {
    const whole = event.toldAt === null || cancelled !== null || (asks && ratioWas !== null && event.askedAt === null)
    questionOnly = !whole && asks && event.closedAt === null && event.askedAt === null
    if (!whole && !questionOnly) return
  }
  const { now } = ibNowOf(deps)
  const message = await pauseMessage({ repos, run, event, what, ratioWas, questionOnly, lang: langOf(deps.lang), now })
  if (message === null) return
  const result = await send(deps, run, message, cancelled)
  if (result === null) return
  if ((deps.allowedChatIds.length === 0 ? result.recorded : result.delivered) === 0) return
  // `gone` and `recorded` have no mark of their own: they are sent once and not repeated.
  if (what === 'pause') {
    if (!questionOnly) await repos.splitEventRepo.setTold(run.id, day, now.at)
    if (asks && message.asked) await repos.splitEventRepo.setAsked(run.id, day, now.at)
  }
  // Any message about the pause that reached him is the day's line of the run.
  await repos.splitEventRepo.claimPauseLine(run.id, now.today)
}

/** One message of a run at a time, each judged by the run and its event as they are when its turn comes. */
export const tellSplitEvent: TellSplit = async (deps, run, event, what, cancelled, ratioWas = null) => {
  const turn = takeSendTurn(deps.repos.splitEventRepo, run.id)
  try {
    await turn.wait()
    await tellInTurn(deps, run.id, event.effectiveOn, what, cancelled, ratioWas)
  } finally {
    turn.done()
  }
}
