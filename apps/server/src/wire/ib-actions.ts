import { DomainError, type ISODate } from '@st/core'
import { buildIbOrdersKeyboard } from '@st/telegram'
import { ibAssumedThrough } from '@st/telegram/ib'
import { t, type Lang } from '@st/telegram/i18n'
import { addIbCorrection } from '../domain/ib/corrections'
import { isIsoDate } from '../domain/ib/entry'
import type { IbLoadRepos } from '../domain/ib/load'
import { nyNowOf, type NyNow } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { resendIfChanged } from '../domain/ib/resend'
import { settleAsAssumed, type IbSettleResult } from '../domain/ib/settle'
import type { IbPlanView } from '../domain/ib/view'
import { parseId } from '../http/params'
import { broadcastNotice, type BroadcastDeps, type NoticeResult } from './broadcast'

export interface IbActionDeps {
  repos: IbLoadRepos & Pick<BroadcastDeps<number>, 'notificationRepo'>
  /** Where orders messages go. A press only ever comes from one of them. */
  allowedChatIds: string[]
  /** `extra` is the inline keyboard of an orders message. */
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: Lang
  today: () => string
  now?: () => Date
}

const SPLIT_ANSWER = /^ib:s:(\d+):(\d{4}-\d{2}-\d{2})$/
const FILLS_ANSWER = /^ib:f:(\d+):(\d{4}-\d{2}-\d{2})$/

/**
 * What an orders message is sent with: one "Split as assumed" button per assumed split, in the order given (oldest first), each naming
 * its day when there are several, then one "Filled as assumed" button for the newest assumed day without a flag.
 * Undefined when the plan has neither.
 */
export function ibOrderButtons(
  runId: number, plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays'>, lang: Lang,
): { reply_markup: ReturnType<typeof buildIbOrdersKeyboard> } | undefined {
  const splits = plan.assumedSplits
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

/**
 * Sends an orders message that replaces the morning's, as the morning's went out: as a notice of the run, recorded once per allowed chat
 * (once for the web when none is allowed) and then sent to each chat, with the plan's buttons under the last chunk.
 * Never rejects: a row or a message that fails is logged and does not stop the rest (`broadcastNotice`).
 */
export function sendIbOrders(
  deps: BroadcastDeps<number>, runId: number, chunks: string[], plan: Pick<IbPlanView, 'assumedSplits' | 'assumedDays'>, lang: Lang,
): Promise<NoticeResult> {
  const text = { record: chunks.join('\n'), send: chunks, extra: ibOrderButtons(runId, plan, lang) }
  return broadcastNotice(deps, runId, text, { kind: 'ib-orders' })
}

/** What a settle did, as the reply says it: the days booked, or that nothing is left, then the flagged days it left. */
function settledText(run: IbRunRow, res: IbSettleResult, lang: Lang): string {
  const item = (d: IbSettleResult['days'][number]) =>
    d.fills === 0 ? t('ib-settled-item-none', lang, { date: d.date })
      : d.fills === 1 ? t('ib-settled-item-one', lang, { date: d.date })
        : t('ib-settled-item', lang, { date: d.date, n: d.fills })
  const head = { name: run.name, ticker: run.ticker }
  const lines = [res.days.length === 0 ? t('ib-settled-nothing', lang, head) : t('ib-settled', lang, { ...head, list: res.days.map(item).join(', ') })]
  if (res.left.length > 0) lines.push(t('ib-settled-left', lang, { list: res.left.map((d) => d.date).join(', ') }))
  return lines.join('\n')
}

export function makeIbActions(deps: IbActionDeps): { onIbAction(chatId: string, cbData: string): Promise<void> } {
  const { repos, lang } = deps

  /** Books the recorded split of that day as the run's answer and answers the line for the chat. Never throws. */
  async function answerSplit(runId: number, effectiveOn: string): Promise<string> {
    try {
      const run = await repos.ibRunRepo.get(runId)
      if (!run) return t('ib-split-gone', lang)
      const id = await addIbCorrection(run, { kind: 'split', effectiveOn }, { repos, now: nyNowOf(deps) })
      const booked = (await repos.ibCorrectionRepo.listForRun(runId)).find((c) => c.id === id)
      if (!booked || booked.ratioNum === null || booked.ratioDen === null) throw new Error(`ib correction ${id} holds no ratio`)
      return t('ib-split-confirmed', lang, { name: run.name, ticker: run.ticker, num: booked.ratioNum, den: booked.ratioDen, date: effectiveOn })
    } catch (e) {
      const kind = e instanceof DomainError ? e.kind : null
      if (kind === 'ib-split-answered') return t('ib-split-already', lang)
      if (kind === 'ib-no-recorded-split') return t('ib-split-gone', lang)
      console.error('ib action failed:', { runId, effectiveOn }, kind ?? String(e))
      return t('ib-action-failed', lang)
    }
  }

  /**
   * Settles the unflagged assumed days up to `through` as assumed and answers the reply for the chat. Never throws.
   * `settled` is the run when at least one day was settled: only then can the day's orders have changed.
   */
  async function settleFills(runId: number, through: ISODate, now: NyNow): Promise<{ text: string; settled: IbRunRow | null }> {
    let run: IbRunRow | null = null
    try {
      run = await repos.ibRunRepo.get(runId)
      if (!run) return { text: t('ib-settled-gone', lang), settled: null }
      const res = await settleAsAssumed(run, through, { repos, now })
      return { text: settledText(run, res, lang), settled: res.days.length > 0 ? run : null }
    } catch (e) {
      const kind = e instanceof DomainError ? e.kind : null
      const refusal = kind === 'ib-settle-with-later' ? 'ib-settled-with-later' : kind === 'ib-settle-flagged-first' ? 'ib-settled-flagged-first' : null
      if (run && refusal) return { text: t(refusal, lang, { name: run.name, ticker: run.ticker }), settled: null }
      console.error('ib action failed:', { runId, through }, kind ?? String(e))
      return { text: t('ib-action-failed', lang), settled: null }
    }
  }

  /**
   * After a settle: when the order day's orders are final and are not the ones last sent, they are logged and sent as the resend route
   * sends them, to every allowed chat: they replace the morning's wherever those went. Never throws: the settle is done and its reply is
   * out, so a failure here is logged and nothing more is said; the owner has the run page.
   */
  async function sendChangedOrders(run: IbRunRow, now: NyNow): Promise<void> {
    try {
      const fresh = await resendIfChanged(run, lang, { repos, now })
      if (!fresh) return
      await sendIbOrders({ allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }, run.id, fresh.chunks, fresh.plan, lang)
    } catch (e) {
      console.error('ib orders after a settle failed:', { runId: run.id }, String(e))
    }
  }

  // One clock for the settle and the orders after it.
  async function onFills(chatId: string, runId: number, through: ISODate): Promise<void> {
    const now = nyNowOf(deps)
    const { text, settled } = await settleFills(runId, through, now)
    await deps.send(chatId, text)
    if (settled) await sendChangedOrders(settled, now)
  }

  // The reply is sent outside the booking's error handling: a reply that cannot be sent is thrown to the bot, not followed by a second line.
  async function onIbAction(chatId: string, cbData: string): Promise<void> {
    const split = SPLIT_ANSWER.exec(cbData)
    const m = split ?? FILLS_ANSWER.exec(cbData)
    const runId = m ? parseId(m[1]!) : null
    const day = m?.[2]
    if (runId === null || !isIsoDate(day)) await deps.send(chatId, t('ib-action-failed', lang))
    else if (split) await deps.send(chatId, await answerSplit(runId, day))
    else await onFills(chatId, runId, day)
  }

  return { onIbAction }
}
