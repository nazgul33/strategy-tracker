import { DomainError, type ISODate } from '@st/core'
import { langOf, t, type Lang, type LangSource } from '@st/telegram/i18n'
import { buildSplitHoldKeyboard, buildSplitPauseKeyboard } from '@st/telegram'
import { renderSplitHoldFigures } from '@st/telegram/split-holds'
import { renderTodayAnswer } from '@st/telegram/split-pause'
import { answerSplit, findSplitRun, splitView, type SplitAnswerRepos, type SplitRunRef, type SplitView } from '../domain/run-split-answer'
import { pauseRunOf } from '../domain/split-open'
import type { SplitPauseRepos } from '../domain/split-pause-types'
import type { TodayAnswer } from '../domain/today-answer'
import { confirmNoSplit, countSplit, resumeRun, type SplitHooks } from './run-resume'
import { pauseFillsText, storedAnswerText } from './split-hold-text'

export interface SplitHoldActionDeps {
  repos: SplitPauseRepos & SplitAnswerRepos
  /** A press only ever comes from one of them. */
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: LangSource
  today: () => ISODate
  now?: () => Date
  /** The look at the price before a Resume, and the orders of today after it or after an answer. */
  splitHooks?: SplitHooks
  /** What follows a stored answer when there are no `splitHooks`; left out, nothing does. A throw is logged and the reply stands. */
  afterSplitAnswer?: (runId: number) => Promise<void>
}

/** What became of today's orders after a stored answer: sent for a run that goes on only. Never throws. */
export async function todayAfterAnswer(repos: Parameters<typeof pauseRunOf>[0], hooks: SplitHooks, runId: number): Promise<TodayAnswer> {
  try {
    if ((await pauseRunOf(repos, runId))?.status !== 'active') return { kind: 'none', why: 'inactive' }
    return await hooks.sendToday(runId)
  } catch (e) {
    console.error('sending today\'s orders after the split answer failed:', runId, String(e))
    return { kind: 'none', why: 'failed' }
  }
}

/**
 * What follows an answer, not known yet: a press made before `ready` is called waits and is then followed by the function given to `ready`
 * (the bot starts polling before the server has the day's dependencies, and Telegram hands it the presses it held while the server was down).
 */
export function lateAfterSplitAnswer(): { run: (runId: number) => Promise<void>; ready: (f: (runId: number) => Promise<void>) => void } {
  let resolve!: (f: (runId: number) => Promise<void>) => void
  const ready = new Promise<(runId: number) => Promise<void>>((r) => { resolve = r })
  return { run: (runId) => ready.then((f) => f(runId)), ready: (f) => resolve(f) }
}

/** The format before the cash in lieu was part of the data: a press of it stores nothing. */
const OLD_CONFIRM = /^sp:c:([1-9]\d*):\d{4}-\d{2}-\d{2}$/
const PRESS = /^sp:(?:(c):(\d+):(\d{4}-\d{2}-\d{2}):(\d{1,15})|(n|r|k|s):(\d+):(\d{4}-\d{2}-\d{2}))$/

interface Reply { text: string; extra?: Record<string, unknown>; stored?: boolean }

const isRunId = (id: number): boolean => Number.isSafeInteger(id) && id >= 1

const join = (...lines: string[]): string => lines.filter((l) => l !== '').join('\n')

export function makeSplitHoldActions(deps: SplitHoldActionDeps): { onSplitHold(chatId: string, cbData: string): Promise<void> } {
  const { repos } = deps

  /** The line that names the question the run has open; empty when it has none. */
  const openQuestion = (run: SplitRunRef, view: SplitView, lang: Lang): string =>
    view.hold !== null && view.question ? t('split-pause-refused', lang, { ticker: run.ticker, day: view.hold.effectiveOn }) : ''

  /** What a press that found no hold to answer says: the stored answer of that day, and the question open now; else that it is out of date. */
  async function settled(run: SplitRunRef | null, day: ISODate, lang: Lang): Promise<string> {
    if (run === null) return t('split-hold-stale', lang)
    const stored = (await repos.runSplitRepo.listForRun(run.id)).find((a) => a.effectiveOn === day)
    const already = stored === undefined ? '' : t('split-hold-already', lang, { answer: await storedAnswerText(repos, run, stored, lang) })
    const view = await splitView(repos, run, deps.today())
    const other = view.hold?.effectiveOn === day ? '' : openQuestion(run, view, lang)
    return join(already, other) || t('split-hold-stale', lang)
  }

  /** The reply to Confirm or No split, and whether it stored an answer. Never throws. */
  async function answer(runId: number, day: ISODate, confirmedCash: number | null, lang: Lang): Promise<Reply> {
    let run: SplitRunRef | null = null
    try {
      run = await findSplitRun(repos, runId)
      if (run === null) return { text: t('split-hold-stale', lang) }
      if (run.status === 'closed') return { text: t('split-pause-closed', lang, { id: run.id }) }
      const view = await splitView(repos, run, deps.today())
      if (view.hold === null || view.hold.effectiveOn !== day || view.prefill === null) return { text: await settled(run, day, lang) }
      const { sharesBefore, sharesAfter, cashInLieuCents } = view.prefill
      if (confirmedCash !== null && sharesAfter !== null && cashInLieuCents !== null && confirmedCash !== cashInLieuCents) {
        const labels = { confirm: t('split-hold-btn-confirm', lang), none: t('split-hold-btn-none', lang) }
        return {
          text: `${t('split-hold-figures-changed', lang)}\n${renderSplitHoldFigures({ sharesBefore, sharesAfter, cashInLieuCents }, lang)}`,
          extra: { reply_markup: buildSplitHoldKeyboard(run.id, day, cashInLieuCents, labels) },
        }
      }
      const input = { effectiveOn: day, sharesBefore: view.prefill.sharesBefore }
      const row = await answerSplit(repos, run, confirmedCash === null ? { ...input, kind: 'none' } : { ...input, kind: 'confirmed', cashInLieuCents: confirmedCash }, deps.today(), Math.floor((deps.now?.() ?? new Date()).getTime() / 1000))
      return { text: await storedAnswerText(repos, run, row, lang), stored: true }
    } catch (e) {
      const kind = e instanceof DomainError ? e.kind : null
      try {
        if (kind === 'split-stale') return { text: t('split-hold-stale', lang) }
        if (kind === 'split-not-held' || kind === 'split-answered') return { text: await settled(run, day, lang) }
        if (kind === 'split-ratio-needed') return { text: t('split-hold-ratio-needed', lang) }
        if (kind === 'split-fills-after') return { text: pauseFillsText((await splitView(repos, run!, deps.today())).fillsAfter, lang) }
      } catch (inner) {
        e = inner
      }
      console.error('split hold action failed:', { runId, effectiveOn: day }, e instanceof DomainError ? e.kind : String(e))
      return { text: t('split-hold-failed', lang) }
    }
  }

  /** What a stored answer adds to its reply: today's orders, or that a run he paused himself stays so. Never throws. */
  async function afterStored(runId: number, reply: string, lang: Lang): Promise<string> {
    try {
      const run = await pauseRunOf(repos, runId)
      if (run?.status === 'paused' && run.pauseCause === null) return join(reply, t('split-pause-stays', lang))
      if (run === null || run.status !== 'active' || deps.splitHooks === undefined) return reply
      return join(reply, renderTodayAnswer(await todayAfterAnswer(repos, deps.splitHooks, runId), lang, run.ticker))
    } catch (e) {
      console.error('split hold: what follows the answer failed:', runId, String(e))
      return reply
    }
  }

  const buttonsOf = (runId: number, day: ISODate, buttons: { press: 'r' | 'k' | 's'; label: string }[]) =>
    ({ reply_markup: buildSplitPauseKeyboard(runId, day, buttons) })

  /** Resume, and No split, I am sure (`sure`). */
  async function resumed(runId: number, sure: boolean, lang: Lang): Promise<Reply> {
    const result = await (sure ? confirmNoSplit : resumeRun)(deps, runId)
    if (result.kind === 'not-found') return { text: t('split-hold-stale', lang) }
    if (result.kind === 'active' || result.kind === 'closed') return { text: t(`split-pause-${result.kind}`, lang, { id: runId }) }
    const ticker = (await pauseRunOf(repos, runId))?.ticker ?? ''
    if (result.kind === 'resumed') return { text: join(t('split-pause-resumed', lang, { id: runId }), renderTodayAnswer(result.today, lang, ticker)) }
    if (result.code === 'split-counted') return { text: t('split-pause-already-counted', lang, { shares: result.shares }) }
    const { effectiveOn: day, found, numerator, denominator } = result.split
    // With "No split, I am sure", a recorded split that is still open is another one he said no to.
    if (!sure || found !== 'recorded') return { text: t('split-pause-refused', lang, { ticker, day }) }
    return {
      text: t('split-pause-one-more', lang, { ticker, num: numerator ?? '', den: denominator ?? '', day }),
      extra: buttonsOf(runId, day, [{ press: 'k', label: t('split-pause-btn-count', lang) }, { press: 's', label: t('split-pause-btn-sure', lang) }]),
    }
  }

  async function counted(runId: number, day: ISODate, lang: Lang): Promise<Reply> {
    const result = await countSplit(deps, runId)
    if (result.kind === 'counted') {
      return {
        text: t('split-pause-counted', lang, { shares: result.shares }),
        extra: buttonsOf(runId, day, [{ press: 'r', label: t('split-pause-btn-resume', lang) }]),
      }
    }
    return { text: t(result.kind === 'refused' && result.code === 'ib-cycle-closed' ? 'split-pause-count-refused' : 'split-hold-stale', lang) }
  }

  async function pressed(press: string, runId: number, day: ISODate, lang: Lang): Promise<Reply> {
    try {
      return press === 'k' ? await counted(runId, day, lang) : await resumed(runId, press === 's', lang)
    } catch (e) {
      console.error('split pause press failed:', { runId, press }, e instanceof DomainError ? e.kind : String(e))
      return { text: t('split-hold-failed', lang) }
    }
  }

  async function oldConfirm(runId: number, lang: Lang): Promise<Reply> {
    try {
      const run = await findSplitRun(repos, runId)
      const line = run === null || run.status === 'closed' ? '' : openQuestion(run, await splitView(repos, run, deps.today()), lang)
      return { text: line || t('split-hold-stale', lang) }
    } catch (e) {
      console.error('split hold action failed:', { runId }, String(e))
      return { text: t('split-hold-failed', lang) }
    }
  }

  // The reply is sent outside the press's error handling: a reply that cannot be sent is thrown to the bot, not followed by a second line.
  async function onSplitHold(chatId: string, cbData: string): Promise<void> {
    if (!deps.allowedChatIds.includes(chatId)) return
    const lang = langOf(deps.lang)
    const old = OLD_CONFIRM.exec(cbData)
    if (old) {
      await deps.send(chatId, (await oldConfirm(Number(old[1]), lang)).text)
      return
    }
    const m = PRESS.exec(cbData)
    if (!m) return
    const confirm = m[1] === 'c'
    const press = confirm ? 'c' : m[5]!
    const runId = Number(confirm ? m[2] : m[6])
    if (!isRunId(runId)) return
    const day = (confirm ? m[3] : m[7]) as ISODate
    const reply = press === 'c' || press === 'n' ? await answer(runId, day, confirm ? Number(m[4]) : null, lang) : await pressed(press, runId, day, lang)
    const text = reply.stored ? await afterStored(runId, reply.text, lang) : reply.text
    if (reply.extra === undefined) await deps.send(chatId, text)
    else await deps.send(chatId, text, reply.extra)
    if (!reply.stored || deps.splitHooks !== undefined || deps.afterSplitAnswer === undefined) return
    try {
      await deps.afterSplitAnswer(runId)
    } catch (e) {
      console.error('split hold: what follows the answer failed:', runId, String(e))
    }
  }

  return { onSplitHold }
}
