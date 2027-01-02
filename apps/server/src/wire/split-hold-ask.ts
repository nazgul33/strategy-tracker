import { buildSplitHoldKeyboard, buildSplitHoldNoneKeyboard } from '@st/telegram'
import { langOf, t, type LangSource } from '@st/telegram/i18n'
import { renderSplitHoldNoRatioQuestion, renderSplitHoldQuestion } from '@st/telegram/split-holds'
import type { HeldSplit } from '../domain/run-split-hold'
import type { SplitAnswerRepos, SplitPrefill, SplitRunRef } from '../domain/run-split-answer'
import { broadcastNotice, type BroadcastDeps } from './broadcast'
import { splitRunView } from './split-hold-text'

export interface SplitHoldAskDeps {
  repos: Pick<SplitAnswerRepos, 'runRepo' | 'vrRunRepo' | 'runSplitRepo'>
  allowedChatIds: string[]
  /** `extra` is the question's inline keyboard. */
  send: BroadcastDeps<number>['send']
  lang: LangSource
  notificationRepo: BroadcastDeps<number>['notificationRepo']
}

// The asks in flight by `<runId>:<day>`: the check, the send and the mark of one question are one step in this process, so that two jobs
// (the 07:30 morning and the recorder step) that ask at once do not both send it. The second caller waits for the first and sends nothing.
const inFlight = new Map<string, Promise<boolean>>()

/**
 * Sends the question of a held run once per run and split day: the text with the Confirm and No split buttons (a hold with no ratio gets its own question and the No split button only), recorded for the run. Marks it
 * asked only when a copy was recorded (so a notice that left no trace is asked again); a send that fails afterwards does not undo the mark,
 * as the question stays on the web. True when the question was sent now. Callers for one run and day are serialized in this process: one that
 * finds another in flight waits for it and answers false. Never throws.
 */
export async function askSplitHold(deps: SplitHoldAskDeps, run: SplitRunRef, hold: HeldSplit, prefill: SplitPrefill): Promise<boolean> {
  const key = `${run.id}:${hold.effectiveOn}`
  const running = inFlight.get(key)
  if (running !== undefined) {
    await running
    return false
  }
  const turn = sendQuestion(deps, run, hold, prefill)
  inFlight.set(key, turn)
  try {
    return await turn
  } finally {
    inFlight.delete(key)
  }
}

async function sendQuestion(deps: SplitHoldAskDeps, run: SplitRunRef, hold: HeldSplit, prefill: SplitPrefill): Promise<boolean> {
  try {
    if (await deps.repos.runSplitRepo.asked(run.id, hold.effectiveOn)) return false
    const view = await splitRunView(deps.repos, run, hold)
    const lang = langOf(deps.lang)
    const none = t('split-hold-btn-none', lang)
    // a hold with no ratio has no figures to confirm: its question is worded apart, with the No split button only
    const { text, reply_markup } = hold.numerator === null || hold.denominator === null || prefill.sharesAfter === null || prefill.cashInLieuCents === null
      ? { text: renderSplitHoldNoRatioQuestion(view, lang), reply_markup: buildSplitHoldNoneKeyboard(run.id, hold.effectiveOn, none) }
      : {
          text: renderSplitHoldQuestion(
            {
              // the question words three sources; a pending split and a price jump are worded as the provider's
              ...view, numerator: hold.numerator, denominator: hold.denominator, source: hold.source === 'pending' || hold.source === 'prices' ? 'provider' : hold.source,
              ...prefill, sharesAfter: prefill.sharesAfter, cashInLieuCents: prefill.cashInLieuCents,
            }, lang,
          ),
          reply_markup: buildSplitHoldKeyboard(run.id, hold.effectiveOn, prefill.cashInLieuCents, prefill.sharesAfter, { confirm: t('split-hold-btn-confirm', lang), none }),
        }
    const { recorded } = await broadcastNotice(
      deps, run.id, { record: text, send: [text], extra: { reply_markup } },
      { kind: 'split-hold-question', extra: { effectiveOn: hold.effectiveOn } },
    )
    if (recorded < 1) return false
    await deps.repos.runSplitRepo.markAsked(run.id, hold.effectiveOn)
    return true
  } catch (e) {
    console.error('split hold question failed:', { runId: run.id, effectiveOn: hold.effectiveOn }, String(e))
    return false
  }
}
