import { DomainError, type ISODate } from '@st/core'
import { t, type Lang } from '@st/telegram/i18n'
import { answerSplit, findSplitRun, splitView, type SplitAnswerRepos, type SplitRunRef } from '../domain/run-split-answer'
import { storedAnswerText } from './split-hold-text'

export interface SplitHoldActionDeps {
  repos: SplitAnswerRepos
  /** A press only ever comes from one of them. */
  allowedChatIds: string[]
  send: (chatId: string, text: string) => Promise<void>
  lang: Lang
  today: () => ISODate
  /** What follows a stored answer (the day's orders of the run); left out, nothing does. A throw is logged and the reply stands. */
  afterSplitAnswer?: (runId: number) => Promise<void>
}

const PRESS = /^sp:(c|n):(\d+):(\d{4}-\d{2}-\d{2})$/

export function makeSplitHoldActions(deps: SplitHoldActionDeps): { onSplitHold(chatId: string, cbData: string): Promise<void> } {
  const { repos, lang } = deps

  /** What a press that found no hold to answer says: the stored answer of that day, or that the question is out of date. */
  async function settled(run: SplitRunRef | null, day: ISODate): Promise<string> {
    const stored = run === null ? undefined : (await repos.runSplitRepo.listForRun(run.id)).find((a) => a.effectiveOn === day)
    return stored === undefined ? t('split-hold-stale', lang) : t('split-hold-already', lang, { answer: await storedAnswerText(repos, run!, stored, lang) })
  }

  /** The reply to a press, and whether it stored an answer. Never throws. */
  async function answer(runId: number, day: ISODate, confirm: boolean): Promise<{ text: string; stored: boolean }> {
    let run: SplitRunRef | null = null
    try {
      run = await findSplitRun(repos, runId)
      if (run === null) return { text: t('split-hold-stale', lang), stored: false }
      const view = await splitView(repos, run, deps.today())
      if (view.hold === null || view.hold.effectiveOn !== day || view.prefill === null) return { text: await settled(run, day), stored: false }
      const row = await answerSplit(repos, run, { effectiveOn: day, kind: confirm ? 'confirmed' : 'none', sharesBefore: view.prefill.sharesBefore }, deps.today())
      return { text: await storedAnswerText(repos, run, row, lang), stored: true }
    } catch (e) {
      const kind = e instanceof DomainError ? e.kind : null
      try {
        if (kind === 'split-stale') return { text: t('split-hold-stale', lang), stored: false }
        if (kind === 'split-not-held' || kind === 'split-answered') return { text: await settled(run, day), stored: false }
        if (kind === 'split-fills-after') return { text: t('split-hold-fills-after', lang), stored: false }
      } catch (inner) {
        e = inner
      }
      console.error('split hold action failed:', { runId, effectiveOn: day }, e instanceof DomainError ? e.kind : String(e))
      return { text: t('split-hold-failed', lang), stored: false }
    }
  }

  // The reply is sent outside the answer's error handling: a reply that cannot be sent is thrown to the bot, not followed by a second line.
  async function onSplitHold(chatId: string, cbData: string): Promise<void> {
    const m = PRESS.exec(cbData)
    if (!m || !deps.allowedChatIds.includes(chatId)) return
    const runId = Number(m[2])
    if (!Number.isSafeInteger(runId) || runId < 1) return
    const { text, stored } = await answer(runId, m[3] as ISODate, m[1] === 'c')
    await deps.send(chatId, text)
    if (!stored || deps.afterSplitAnswer === undefined) return
    try {
      await deps.afterSplitAnswer(runId)
    } catch (e) {
      console.error('split hold: what follows the answer failed:', runId, String(e))
    }
  }

  return { onSplitHold }
}
