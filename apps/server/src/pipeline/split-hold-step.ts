import type { ISODate } from '@st/calendar'
import { renderSplitHoldAutoLine, renderSplitHoldDigestLine } from '@st/telegram/split-holds'
import type { PriceSplitRow } from '../domain/repo-types'
import { answerAuto, splitView, type SplitAnswerRepos, type SplitRunRef } from '../domain/run-split-answer'
import { loadSplitHold, type HeldSplit } from '../domain/run-split-hold'
import { closeThroughAnswers } from '../domain/run-split-prefill'
import type { RunSplitAnswerRow } from '../domain/run-split-types'
import { askSplitHold } from '../wire/split-hold-ask'
import { splitRunView } from '../wire/split-hold-text'
import type { CheckedClose } from './close'
import type { DayDeps } from './day'
import { notifyDay } from './notify'

/** What the hold step found: the hold the run is still under (null: none), and the answers and splits its rule read, for the close read through them. */
export interface HoldStep {
  hold: HeldSplit | null; answers: RunSplitAnswerRow[]; splits: PriceSplitRow[]
  /** The answer this step stored by itself (C4); absent when it stored none. */
  auto?: RunSplitAnswerRow
}

/** The day repositories as the split answer service reads them. */
const answerRepos = (deps: DayDeps): SplitAnswerRepos => deps.repos

/**
 * The first step of a job over a mean reversion or VR run of an active or paused status, outside any run lock: reads the run's hold; with
 * none it answers so. A run that holds no shares is answered by itself (C4: `answerAuto`) and told in one line; any other held run is asked
 * once (`askSplitHold`: serialized per run and day, so the 07:30 job and the recorder step cannot both send it) and answers its hold. A
 * failure of the question is logged by it and does not change the answer; a failed read throws.
 */
export async function holdStep(deps: DayDeps, run: SplitRunRef, today: ISODate): Promise<HoldStep> {
  const repos = answerRepos(deps)
  const first = await loadSplitHold(repos, run, today)
  if (first.hold === null) return first
  const auto = await answerAuto(repos, run, first.hold, today, (deps.now ?? (() => new Date()))())
  if (auto !== null) {
    const view = await splitRunView(repos, run, auto)
    await notifyDay(deps, run.id, renderSplitHoldAutoLine(view, deps.digestLang), 'split-hold-auto')
    return { hold: null, answers: [...first.answers, auto], splits: first.splits, auto }
  }
  // `answerAuto` also answers null when the owner answered since the first read: read again, so that a hold that has ended is not returned
  const loaded = await loadSplitHold(repos, run, today)
  if (loaded.hold === null) return loaded
  // Asked already: nothing to work out (the question itself checks again, serialized).
  if (await repos.runSplitRepo.asked(run.id, loaded.hold.effectiveOn)) return loaded
  const view = await splitView(repos, run, today)
  if (view.hold !== null && view.prefill !== null) {
    await askSplitHold(
      { repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.digestLang, notificationRepo: deps.repos.notificationRepo },
      run, view.hold, view.prefill,
    )
  }
  return loaded
}

/** The line a held run's morning message is: that it is held for the split and how to answer; sent as its own notice for the run. */
export async function sendHeldLine(deps: DayDeps, run: SplitRunRef, hold: HeldSplit, kind: string): Promise<void> {
  const view = await splitRunView(answerRepos(deps), run, hold)
  await notifyDay(deps, run.id, renderSplitHoldDigestLine(view, deps.digestLang), kind)
}

/** A paused run is asked (or answered by itself) and planned nothing; a failure is logged and goes no further. */
export async function holdStepOfPaused(deps: DayDeps, run: SplitRunRef, today: ISODate): Promise<void> {
  try {
    await holdStep(deps, run, today)
  } catch (e) {
    console.error('split hold step of a paused run failed:', { runId: run.id, ticker: run.ticker }, String(e))
  }
}

/** A checked close in the terms of `today`, read through the run's answered splits the provider has not recorded (C9). */
export function closeThrough(checked: CheckedClose, step: Pick<HoldStep, 'answers' | 'splits'>, today: ISODate): CheckedClose {
  return { closeDate: checked.closeDate, close: closeThroughAnswers({ date: checked.closeDate, close: checked.close }, step.answers, step.splits, today) }
}
