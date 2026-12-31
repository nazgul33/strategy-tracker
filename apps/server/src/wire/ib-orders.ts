import { buildIbOrdersKeyboard } from '@st/telegram'
import { ibAssumedThrough } from '@st/telegram/ib'
import { t, type Lang } from '@st/telegram/i18n'
import { resendIfChanged, type IbResendOpts } from '../domain/ib/resend'
import type { IbDayLogRepo, IbDelivery, IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import type { IbPlanView } from '../domain/ib/view'
import type { SendTurn } from '../domain/send-turns'
import { broadcastNotice, type BroadcastDeps, type NoticeResult, type NoticeText } from './broadcast'

/**
 * What an orders message is sent with: one "Split as assumed" button per assumed split, in the order given (oldest first), each naming
 * its day when there are several, then one "Filled as assumed" button for the newest assumed day without a flag.
 * A split dated after the plan's day gets none: its press would be answered with a refusal. Undefined when the plan has neither.
 */
export function ibOrderButtons(
  runId: number, plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays' | 'date'>, lang: Lang,
): { reply_markup: ReturnType<typeof buildIbOrdersKeyboard> } | undefined {
  const splits = plan.assumedSplits.filter((s) => s.effectiveOn <= plan.date)
  const through = ibAssumedThrough(plan.assumedDays)
  if (splits.length === 0 && through === null) return undefined
  const label = (date: string) => (splits.length === 1 ? t('ib-btn-split-assumed', lang) : t('ib-btn-split-assumed-dated', lang, { date }))
  return {
    reply_markup: buildIbOrdersKeyboard(
      runId, splits.map((s) => ({ effectiveOn: s.effectiveOn, label: label(s.effectiveOn) })),
      through === null ? null : { through, label: t('ib-btn-filled-assumed', lang) },
    ),
  }
}

/** An orders message as a notice: recorded once per chat, sent in chunks, with the plan's buttons under the last one. */
export const ibOrdersNotice = (
  runId: number, chunks: string[], plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays' | 'date'>, lang: Lang,
): NoticeText => ({ record: chunks.join('\n'), send: chunks, extra: ibOrderButtons(runId, plan, lang) })

/** A logged orders message: its row, its text and the turn its sender waits for (`logStoredDay`, `resendIfChanged`, `fixDay`). */
export interface IbLoggedOrders { logId: number; chunks: string[]; turn: SendTurn }

/** 'web' with no allowed chat; else 'telegram' when at least one chat got every part, 'none' otherwise. */
export function deliveryOf(allowedChats: number, res: Pick<NoticeResult, 'delivered'>): IbDelivery {
  if (allowedChats === 0) return 'web'
  return res.delivered > 0 ? 'telegram' : 'none'
}

/**
 * Sends a logged orders message as a notice of the run, recorded once per allowed chat (once for the web when none is allowed) and then sent
 * to each chat, with the plan's buttons under the last chunk. It first waits for the message's turn, so that the run's messages go out in
 * the order their rows were written, and marks the turn done in a `finally`; then it writes the row's delivery (`deliveryOf`): `telegram`,
 * `web` or `none`, and `none` when the build or the send threw before the end. The row is `pending` until then.
 * Answers the delivery and the number of notice rows recorded. Never rejects: a row or a message that fails is logged and does not stop the
 * rest (`broadcastNotice`).
 */
export function sendIbOrders(
  deps: BroadcastDeps<number>, dayLogs: Pick<IbDayLogRepo, 'setDelivery'>, runId: number, logged: IbLoggedOrders,
  plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays' | 'date'>, lang: Lang,
): Promise<{ delivery: IbDelivery; recorded: number }> {
  return sendIbOrdersFrom(dayLogs, runId, logged, () => ({ deps, plan, lang }))
}

/**
 * `sendIbOrders` for a caller that builds its arguments from live deps (the chats, the clock's language): `build` runs inside the guard, so a
 * throw while building them writes `none` and lets the turn go like any other throw before the end.
 */
export async function sendIbOrdersFrom(
  dayLogs: Pick<IbDayLogRepo, 'setDelivery'>, runId: number, logged: IbLoggedOrders,
  build: () => { deps: BroadcastDeps<number>; plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays' | 'date'>; lang: Lang },
): Promise<{ delivery: IbDelivery; recorded: number }> {
  let delivery: IbDelivery = 'none'
  let recorded = 0
  try {
    const { deps, plan, lang } = build()
    await logged.turn.wait()
    const res = await broadcastNotice(deps, runId, ibOrdersNotice(runId, logged.chunks, plan, lang), { kind: 'ib-orders' })
    recorded = res.recorded
    delivery = deliveryOf(deps.allowedChatIds.length, res)
  } catch (e) {
    console.error('ib orders message failed:', { runId, logId: logged.logId }, String(e))
  } finally {
    logged.turn.done()
  }
  try {
    await dayLogs.setDelivery(logged.logId, delivery)
  } catch (e) {
    console.error('ib orders delivery not written:', { runId, logId: logged.logId, delivery }, String(e))
  }
  return { delivery, recorded }
}

/**
 * For the candle steps, the start-up and an amended split (no write of the owner's ends here: `afterWrite`): when the order day's orders are
 * final and are not the ones last sent, they are logged as a `resend` row and sent to every
 * allowed chat: they replace the morning's wherever those went. Answers the row's delivery when they were logged and at least one notice was
 * recorded or a chat got the message: a chat whose send failed does not make it null (the delivery is `none` then); null when nothing
 * was logged, or no notice row was recorded and no chat got the message (the manual resend's `sent` alone means recorded).
 * `onlyReplace`: only orders sent for the day before are replaced; a run with none sent for it is sent nothing (`resendIfChanged`).
 * Never throws: the caller's step is done, so a failure here is logged and nothing more is said; the owner has the run page.
 */
export async function sendChangedOrders(
  run: IbRunRow, lang: Lang, deps: IbPlanDeps & { notify: BroadcastDeps<number> }, opts: IbResendOpts = {},
): Promise<IbDelivery | null> {
  try {
    const fresh = await resendIfChanged(run, lang, deps, opts)
    if (!fresh) return null
    try {
      const sent = await sendIbOrdersFrom(deps.repos.ibDayLogRepo, run.id, fresh, () => ({ deps: deps.notify, plan: fresh.plan, lang }))
      return sent.recorded > 0 || sent.delivery === 'telegram' ? sent.delivery : null
    } finally {
      fresh.turn.done()
    }
  } catch (e) {
    console.error('ib orders after a settle failed:', { runId: run.id }, String(e))
    return null
  }
}
