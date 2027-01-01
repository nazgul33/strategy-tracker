import { DomainError, type ISODate } from '@st/core'
import { langOf, t, type Lang, type LangSource } from '@st/telegram/i18n'
import { buildSplitHoldKeyboard } from '@st/telegram'
import { renderSplitHoldFigures } from '@st/telegram/split-holds'
import { answerSplit, findSplitRun, splitView, type SplitAnswerRepos, type SplitRunRef } from '../domain/run-split-answer'
import { storedAnswerText } from './split-hold-text'

export interface SplitHoldActionDeps {
  repos: SplitAnswerRepos
  /** A press only ever comes from one of them. */
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: LangSource
  today: () => ISODate
  now?: () => Date
  /** What follows a stored answer (the day's orders of the run); left out, nothing does. A throw is logged and the reply stands. */
  afterSplitAnswer?: (runId: number) => Promise<void>
}

/** `sp:c:<runId>:<day>:<cents>` (Confirm, with the cash in lieu the question showed) or `sp:n:<runId>:<day>` (No split). */
/**
 * What follows an answer, not known yet: a press made before `ready` is called waits and is then followed by the function given to `ready`
 * (the bot starts polling before the server has the day's dependencies, and Telegram hands it the presses it held while the server was down).
 */
export function lateAfterSplitAnswer(): { run: (runId: number) => Promise<void>; ready: (f: (runId: number) => Promise<void>) => void } {
  let resolve!: (f: (runId: number) => Promise<void>) => void
  const ready = new Promise<(runId: number) => Promise<void>>((r) => { resolve = r })
  return { run: (runId) => ready.then((f) => f(runId)), ready: (f) => resolve(f) }
}

/** The format before the cash in lieu was part of the data: a press of it is answered as out of date. */
const OLD_CONFIRM = /^sp:c:[1-9]\d*:\d{4}-\d{2}-\d{2}$/
const PRESS = /^sp:(?:(c):(\d+):(\d{4}-\d{2}-\d{2}):(\d{1,15})|(n):(\d+):(\d{4}-\d{2}-\d{2}))$/

export function makeSplitHoldActions(deps: SplitHoldActionDeps): { onSplitHold(chatId: string, cbData: string): Promise<void> } {
  const { repos } = deps

  /** What a press that found no hold to answer says: the stored answer of that day, or that the question is out of date. */
  async function settled(run: SplitRunRef | null, day: ISODate, lang: Lang): Promise<string> {
    const stored = run === null ? undefined : (await repos.runSplitRepo.listForRun(run.id)).find((a) => a.effectiveOn === day)
    return stored === undefined ? t('split-hold-stale', lang) : t('split-hold-already', lang, { answer: await storedAnswerText(repos, run!, stored, lang) })
  }

  /** The reply to a press, and whether it stored an answer. Never throws. */
  async function answer(runId: number, day: ISODate, confirmedCash: number | null, lang: Lang): Promise<{ text: string; stored: boolean; extra?: Record<string, unknown> }> {
    let run: SplitRunRef | null = null
    try {
      run = await findSplitRun(repos, runId)
      if (run === null) return { text: t('split-hold-stale', lang), stored: false }
      const view = await splitView(repos, run, deps.today())
      if (view.hold === null || view.hold.effectiveOn !== day || view.prefill === null) return { text: await settled(run, day, lang), stored: false }
      const { sharesBefore, sharesAfter, cashInLieuCents } = view.prefill
      if (confirmedCash !== null && sharesAfter !== null && cashInLieuCents !== null && confirmedCash !== cashInLieuCents) {
        const labels = { confirm: t('split-hold-btn-confirm', lang), none: t('split-hold-btn-none', lang) }
        return {
          text: `${t('split-hold-figures-changed', lang)}\n${renderSplitHoldFigures({ sharesBefore, sharesAfter, cashInLieuCents }, lang)}`, stored: false,
          extra: { reply_markup: buildSplitHoldKeyboard(run.id, day, cashInLieuCents, labels) },
        }
      }
      const input = { effectiveOn: day, sharesBefore: view.prefill.sharesBefore }
      const row = await answerSplit(repos, run, confirmedCash === null ? { ...input, kind: 'none' } : { ...input, kind: 'confirmed', cashInLieuCents: confirmedCash }, deps.today(), Math.floor((deps.now?.() ?? new Date()).getTime() / 1000))
      return { text: await storedAnswerText(repos, run, row, lang), stored: true }
    } catch (e) {
      const kind = e instanceof DomainError ? e.kind : null
      try {
        if (kind === 'split-stale') return { text: t('split-hold-stale', lang), stored: false }
        if (kind === 'split-not-held' || kind === 'split-answered') return { text: await settled(run, day, lang), stored: false }
        if (kind === 'split-ratio-needed') return { text: t('split-hold-ratio-needed', lang), stored: false }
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
    const lang = langOf(deps.lang)
    if (OLD_CONFIRM.test(cbData) && deps.allowedChatIds.includes(chatId)) {
      await deps.send(chatId, t('split-hold-stale', lang))
      return
    }
    const m = PRESS.exec(cbData)
    if (!m || !deps.allowedChatIds.includes(chatId)) return
    const confirm = m[1] === 'c'
    const runId = Number(confirm ? m[2] : m[6])
    if (!Number.isSafeInteger(runId) || runId < 1) return
    const { text, stored, extra } = await answer(runId, (confirm ? m[3] : m[7]) as ISODate, confirm ? Number(m[4]) : null, lang)
    if (extra === undefined) await deps.send(chatId, text)
    else await deps.send(chatId, text, extra)
    if (!stored || deps.afterSplitAnswer === undefined) return
    try {
      await deps.afterSplitAnswer(runId)
    } catch (e) {
      console.error('split hold: what follows the answer failed:', runId, String(e))
    }
  }

  return { onSplitHold }
}
