import { DomainError, type ISODate } from '@st/core'
import { langOf, t, type Lang, type LangSource } from '@st/telegram/i18n'
import { buildSplitHoldKeyboard, buildSplitPauseKeyboard } from '@st/telegram'
import { renderSplitHoldFigures } from '@st/telegram/split-holds'
import { renderTodayAnswer } from '@st/telegram/split-pause'
import { answerSplit, findSplitRun, splitView, type SplitAnswerInput, type SplitAnswerRepos, type SplitRunRef, type SplitView } from '../domain/run-split-answer'
import type { RunSplitAnswerRow } from '../domain/run-split-types'
import { near } from '../domain/split-calendar'
import { askedSplit, pauseRunOf, type OpenSplit } from '../domain/split-open'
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
 * `answerSplit`, and whether a VR cycle's V, band and Pool stay as worked out from the old count: the answer has figures, it took the place of a
 * "no split", and the latest cycle was opened in between (it starts on or after the split's day and was created no earlier than the "no split").
 * A cycle that cannot be read is logged and nothing is said of it.
 */
export async function answerWithCycleKept(
  repos: SplitAnswerRepos, run: SplitRunRef, input: SplitAnswerInput, today: ISODate, at: number,
): Promise<{ answer: RunSplitAnswerRow; cycleKept: boolean }> {
  // read before the answer, which deletes the "no split" it replaces
  const denial = (await repos.runSplitRepo.listForRun(run.id)).find((a) => a.kind === 'none' && near(a.effectiveOn, input.effectiveOn))
  const answer = await answerSplit(repos, run, input, today, at)
  if (denial === undefined || run.strategy !== 'vr' || answer.kind === 'none') return { answer, cycleKept: false }
  try {
    const cycle = await repos.vrCycleRepo.latest(run.id)
    return { answer, cycleKept: cycle !== null && cycle.startDate >= answer.effectiveOn && cycle.createdAt >= denial.createdAt }
  } catch (e) {
    console.error('split answer: the latest cycle could not be read:', run.id, String(e))
    return { answer, cycleKept: false }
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

/** The formats without the share count the button names, with or without the cash in lieu: a press of one stores nothing. */
const OLD_CONFIRM = /^sp:c:([1-9]\d*):\d{4}-\d{2}-\d{2}(?::\d{1,15})?$/
const PRESS = /^sp:(?:(c):(\d+):(\d{4}-\d{2}-\d{2}):(\d{1,15}):(\d{1,15})|(n|r|k|s):(\d+):(\d{4}-\d{2}-\d{2}))$/

/** What a Telegram reply appends. A list sent again says so at its own head, in the same chat, so the reply does not. */
const todayReply = (a: TodayAnswer, lang: Lang, ticker: string): string => (a.kind === 'sent' ? '' : renderTodayAnswer(a, lang, ticker))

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

  /** The reply to Confirm (`shown`: the figures its button carried) or No split (null), and whether it stored an answer. Never throws. */
  async function answer(runId: number, day: ISODate, shown: { cash: number; shares: number } | null, lang: Lang): Promise<Reply> {
    let run: SplitRunRef | null = null
    try {
      run = await findSplitRun(repos, runId)
      if (run === null) return { text: t('split-hold-stale', lang) }
      if (run.status === 'closed') return { text: t('split-pause-closed', lang, { id: run.id }) }
      const view = await splitView(repos, run, deps.today())
      if (view.hold === null || view.hold.effectiveOn !== day || view.prefill === null) return { text: await settled(run, day, lang) }
      const { sharesBefore, sharesAfter, cashInLieuCents } = view.prefill
      if (shown !== null && sharesAfter !== null && cashInLieuCents !== null && (shown.cash !== cashInLieuCents || shown.shares !== sharesAfter)) {
        const labels = { confirm: t('split-hold-btn-confirm', lang), none: t('split-hold-btn-none', lang) }
        return {
          text: `${t('split-hold-figures-changed', lang)}\n${renderSplitHoldFigures({ sharesBefore, sharesAfter, cashInLieuCents }, lang)}`,
          extra: { reply_markup: buildSplitHoldKeyboard(run.id, day, cashInLieuCents, sharesAfter, labels) },
        }
      }
      const input = { effectiveOn: day, sharesBefore: view.prefill.sharesBefore }
      const given: SplitAnswerInput = shown === null
        ? { ...input, kind: 'none' }
        : { ...input, kind: 'confirmed', sharesAfter: shown.shares, cashInLieuCents: shown.cash }
      const at = Math.floor((deps.now?.() ?? new Date()).getTime() / 1000)
      const { answer: row, cycleKept } = await answerWithCycleKept(repos, run, given, deps.today(), at)
      const text = await storedAnswerText(repos, run, row, lang)
      return { text: join(text, cycleKept ? t('split-pause-cycle-kept', lang) : ''), stored: true }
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
      return join(reply, todayReply(await todayAfterAnswer(repos, deps.splitHooks, runId), lang, run.ticker))
    } catch (e) {
      console.error('split hold: what follows the answer failed:', runId, String(e))
      return reply
    }
  }

  const buttonsOf = (runId: number, day: ISODate, buttons: { press: 'r' | 'k' | 's'; label: string }[]) =>
    ({ reply_markup: buildSplitPauseKeyboard(runId, day, buttons) })

  /** The next split that waits for [Count the split] or [No split, I am sure], with its own two buttons. */
  const oneMore = (runId: number, ticker: string, split: Pick<OpenSplit, 'effectiveOn' | 'numerator' | 'denominator'>, lang: Lang): Reply => ({
    text: t('split-pause-one-more', lang, { ticker, num: split.numerator ?? '', den: split.denominator ?? '', day: split.effectiveOn }),
    extra: buttonsOf(runId, split.effectiveOn, [{ press: 'k', label: t('split-pause-btn-count', lang) }, { press: 's', label: t('split-pause-btn-sure', lang) }]),
  })

  /**
   * IB: one of those two (`press`) under the message of a split that is no longer the one asked (a second tap, an older message): what waits
   * now. Null: the press acts. Count the split removes a "no split", so it is held back on an active run too.
   */
  async function ofAnotherSplit(press: 'k' | 's', runId: number, day: ISODate, lang: Lang): Promise<Reply | null> {
    const run = await pauseRunOf(repos, runId)
    if (run?.strategy !== 'ib' || (press === 's' && run.status !== 'paused')) return null
    const { hold } = await askedSplit(repos, run, deps.today())
    if (hold === null || hold.found !== 'recorded' || near(hold.effectiveOn, day)) return null
    const stays = run.status === 'paused'
      && (await repos.ibCorrectionRepo.listForRun(runId)).some((c) => c.kind === 'none' && near(c.effectiveOn, day))
    const waiting = oneMore(runId, run.ticker, hold, lang)
    return stays ? waiting : { ...waiting, text: t('split-pause-refused', lang, { ticker: run.ticker, day: hold.effectiveOn }) }
  }

  /** Resume, and No split, I am sure (`sure`). */
  async function resumed(runId: number, day: ISODate, sure: boolean, lang: Lang): Promise<Reply> {
    const result = await (sure ? confirmNoSplit : resumeRun)(deps, runId)
    if (result.kind === 'not-found') return { text: t('split-hold-stale', lang) }
    if (result.kind === 'active' || result.kind === 'closed') return { text: t(`split-pause-${result.kind}`, lang, { id: runId }) }
    const ticker = (await pauseRunOf(repos, runId))?.ticker ?? ''
    if (result.kind === 'resumed') return { text: join(t('split-pause-resumed', lang, { id: runId }), todayReply(result.today, lang, ticker)) }
    if (result.code === 'split-counted') {
      const extra = buttonsOf(runId, day, [{ press: 'r', label: t('split-pause-btn-resume', lang) }])
      return { text: t('split-pause-already-counted', lang, { shares: result.shares }), extra }
    }
    // With "No split, I am sure", a recorded split that is still open is another one he said no to.
    if (sure && result.split.found === 'recorded') return oneMore(runId, ticker, result.split, lang)
    return { text: t('split-pause-refused', lang, { ticker, day: result.split.effectiveOn }) }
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
      const other = press === 'k' || press === 's' ? await ofAnotherSplit(press, runId, day, lang) : null
      if (other !== null) return other
      return press === 'k' ? await counted(runId, day, lang) : await resumed(runId, day, press === 's', lang)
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
    const press = confirm ? 'c' : m[6]!
    const runId = Number(confirm ? m[2] : m[7])
    if (!isRunId(runId)) return
    const day = (confirm ? m[3] : m[8]) as ISODate
    const shown = confirm ? { cash: Number(m[4]), shares: Number(m[5]) } : null
    const reply = press === 'c' || press === 'n' ? await answer(runId, day, shown, lang) : await pressed(press, runId, day, lang)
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
