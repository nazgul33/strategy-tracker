import { DomainError } from '@st/core'
import { buildIbOrdersKeyboard } from '@st/telegram'
import { ibAssumedThrough } from '@st/telegram/ib'
import { t, type Lang } from '@st/telegram/i18n'
import { addIbCorrection } from '../domain/ib/corrections'
import { isIsoDate } from '../domain/ib/entry'
import type { IbLoadRepos } from '../domain/ib/load'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbPlanView } from '../domain/ib/view'
import { parseId } from '../http/params'

export interface IbActionDeps {
  repos: IbLoadRepos
  send: (chatId: string, text: string) => Promise<void>
  lang: Lang
  today: () => string
  now?: () => Date
}

const SPLIT_ANSWER = /^ib:s:(\d+):(\d{4}-\d{2}-\d{2})$/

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

  // The reply is sent outside the booking's error handling: a reply that cannot be sent is thrown to the bot, not followed by a second line.
  async function onIbAction(chatId: string, cbData: string): Promise<void> {
    const m = SPLIT_ANSWER.exec(cbData)
    const runId = m ? parseId(m[1]!) : null
    const text = !m || runId === null || !isIsoDate(m[2]) ? t('ib-action-failed', lang) : await answerSplit(runId, m[2])
    await deps.send(chatId, text)
  }

  return { onIbAction }
}
