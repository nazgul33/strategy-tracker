import { buildIbOrdersKeyboard } from '@st/telegram'
import { ibAssumedThrough } from '@st/telegram/ib'
import { t, type Lang } from '@st/telegram/i18n'
import { resendIfChanged, type IbResendOpts } from '../domain/ib/resend'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { IbReadDeps } from '../domain/ib/runs'
import type { IbPlanView } from '../domain/ib/view'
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

/**
 * Sends an orders message that replaces the morning's, as the morning's went out: as a notice of the run, recorded once per allowed chat
 * (once for the web when none is allowed) and then sent to each chat, with the plan's buttons under the last chunk.
 * Never rejects: a row or a message that fails is logged and does not stop the rest (`broadcastNotice`).
 */
export function sendIbOrders(
  deps: BroadcastDeps<number>, runId: number, chunks: string[], plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays' | 'date'>, lang: Lang,
): Promise<NoticeResult> {
  return broadcastNotice(deps, runId, ibOrdersNotice(runId, chunks, plan, lang), { kind: 'ib-orders' })
}

/**
 * After a settle: when the order day's orders are final and are not the ones last sent, they are logged as a `resend` row and sent to every
 * allowed chat: they replace the morning's wherever those went. True when they were logged and at least one notice was recorded, as the
 * manual resend's `sent` is: a chat whose send failed does not make it false.
 * `onlyReplace`: only orders sent for the day before are replaced; a run with none sent for it is sent nothing (`resendIfChanged`).
 * Never throws: the settle is done, so a failure here is logged and nothing more is said; the owner has the run page.
 */
export async function sendChangedOrders(
  run: IbRunRow, lang: Lang, deps: IbReadDeps & { notify: BroadcastDeps<number> }, opts: IbResendOpts = {},
): Promise<boolean> {
  try {
    const fresh = await resendIfChanged(run, lang, deps, opts)
    if (!fresh) return false
    return (await sendIbOrders(deps.notify, run.id, fresh.chunks, fresh.plan, lang)).recorded > 0
  } catch (e) {
    console.error('ib orders after a settle failed:', { runId: run.id }, String(e))
    return false
  }
}
