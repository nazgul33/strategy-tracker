import { buildSplitHoldKeyboard } from '@st/telegram'
import { t, type Lang } from '@st/telegram/i18n'
import { renderSplitHoldQuestion } from '@st/telegram/split-holds'
import type { HeldSplit } from '../domain/run-split-hold'
import type { SplitAnswerRepos, SplitPrefill, SplitRunRef } from '../domain/run-split-answer'
import { broadcastNotice, type BroadcastDeps } from './broadcast'
import { splitRunView } from './split-hold-text'

export interface SplitHoldAskDeps {
  repos: Pick<SplitAnswerRepos, 'runRepo' | 'vrRunRepo' | 'runSplitRepo'>
  allowedChatIds: string[]
  /** `extra` is the question's inline keyboard. */
  send: BroadcastDeps<number>['send']
  lang: Lang
  notificationRepo: BroadcastDeps<number>['notificationRepo']
}

/**
 * Sends the question of a held run once per run and split day: the text with the Confirm and No split buttons, recorded for the run. Marks it
 * asked only when a copy was recorded (so a notice that left no trace is asked again); a send that fails afterwards does not undo the mark,
 * as the question stays on the web. True when the question was sent now. Never throws.
 */
export async function askSplitHold(deps: SplitHoldAskDeps, run: SplitRunRef, hold: HeldSplit, prefill: SplitPrefill): Promise<boolean> {
  try {
    if (await deps.repos.runSplitRepo.asked(run.id, hold.effectiveOn)) return false
    const view = await splitRunView(deps.repos, run, hold)
    const text = renderSplitHoldQuestion({ ...view, source: hold.source, ...prefill }, deps.lang)
    const labels = { confirm: t('split-hold-btn-confirm', deps.lang), none: t('split-hold-btn-none', deps.lang) }
    const { recorded } = await broadcastNotice(
      deps, run.id, { record: text, send: [text], extra: { reply_markup: buildSplitHoldKeyboard(run.id, hold.effectiveOn, labels) } },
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
