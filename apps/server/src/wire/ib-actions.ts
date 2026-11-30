import { DomainError, type ISODate } from '@st/core'
import { t, type Lang } from '@st/telegram/i18n'
import { addIbCorrection } from '../domain/ib/corrections'
import { isIsoDate } from '../domain/ib/entry'
import type { IbLoadRepos } from '../domain/ib/load'
import { nyNowOf, type NyNow } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { settleAsAssumed, type IbSettleResult } from '../domain/ib/settle'
import { parseId } from '../http/params'
import type { BroadcastDeps } from './broadcast'
import { sendChangedOrders } from './ib-orders'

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

/** What a settle did, as the reply says it: the days booked, or that nothing is left up to the day the button named, then the days it left. */
function settledText(run: IbRunRow, through: ISODate, res: IbSettleResult, lang: Lang): string {
  const item = (d: IbSettleResult['days'][number]) =>
    d.fills === 0 ? t('ib-settled-item-none', lang, { date: d.date })
      : d.fills === 1 ? t('ib-settled-item-one', lang, { date: d.date })
        : t('ib-settled-item', lang, { date: d.date, n: d.fills })
  const head = { name: run.name, ticker: run.ticker }
  const lines = [res.days.length === 0 ? t('ib-settled-nothing', lang, { ...head, date: through }) : t('ib-settled', lang, { ...head, list: res.days.map(item).join(', ') })]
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
   * Settles the unflagged assumed days up to `through` as assumed and answers the reply for the chat. Never throws. One reading of the
   * clock serves the settle and the orders after it. `settled` is the run when at least one day was settled: only then can the day's
   * orders have changed.
   */
  async function settleFills(runId: number, through: ISODate): Promise<{ text: string; settled: { run: IbRunRow; now: NyNow } | null }> {
    let run: IbRunRow | null = null
    try {
      const now = nyNowOf(deps)
      run = await repos.ibRunRepo.get(runId)
      if (!run) return { text: t('ib-settled-gone', lang), settled: null }
      const res = await settleAsAssumed(run, through, { repos, now })
      return { text: settledText(run, through, res, lang), settled: res.days.length > 0 ? { run, now } : null }
    } catch (e) {
      const kind = e instanceof DomainError ? e.kind : null
      const refusal = kind === 'ib-settle-with-later' ? 'ib-settled-with-later' : kind === 'ib-settle-flagged-first' ? 'ib-settled-flagged-first' : null
      if (run && refusal) return { text: t(refusal, lang, { name: run.name, ticker: run.ticker }), settled: null }
      console.error('ib action failed:', { runId, through }, kind ?? String(e))
      return { text: t('ib-settle-failed', lang), settled: null }
    }
  }

  async function onFills(chatId: string, runId: number, through: ISODate): Promise<void> {
    const { text, settled } = await settleFills(runId, through)
    await deps.send(chatId, text)
    if (settled) await sendChangedOrders(settled.run, lang, { repos, now: settled.now, notify: { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo } })
  }

  // The reply is sent outside the booking's error handling: a reply that cannot be sent is thrown to the bot, not followed by a second line.
  async function onIbAction(chatId: string, cbData: string): Promise<void> {
    const split = SPLIT_ANSWER.exec(cbData)
    const m = split ?? FILLS_ANSWER.exec(cbData)
    const runId = m ? parseId(m[1]!) : null
    const day = m?.[2]
    if (runId === null || !isIsoDate(day)) await deps.send(chatId, t(cbData.startsWith('ib:f:') ? 'ib-settle-failed' : 'ib-action-failed', lang))
    else if (split) await deps.send(chatId, await answerSplit(runId, day))
    else await onFills(chatId, runId, day)
  }

  return { onIbAction }
}
