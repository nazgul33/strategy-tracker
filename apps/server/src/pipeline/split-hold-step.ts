import type { ISODate } from '@st/calendar'
import { renderSplitHoldAutoLine, renderSplitHoldDigestLine } from '@st/telegram/split-holds'
import { langOf } from '@st/telegram/i18n'
import type { PriceSplitRow } from '../domain/repo-types'
import { nyNowOf } from '../domain/ib/order-day'
import { answerAuto, splitView, type SplitAnswerRepos, type SplitRunRef } from '../domain/run-split-answer'
import { loadSplitHold, type HeldSplit } from '../domain/run-split-hold'
import { closeThroughAnswers } from '../domain/run-split-prefill'
import type { RunSplitAnswerRow } from '../domain/run-split-types'
import { liveRuns } from '../domain/split-open'
import { askSplitHold } from '../wire/split-hold-ask'
import { splitRunView } from '../wire/split-hold-text'
import { pauseLineText } from '../wire/split-pause-line'
import type { CheckedClose } from './close'
import type { DayDeps } from './day'
import { notifyDay } from './notify'
import { sendVrNoticeOnce } from './vr-day-notices'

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
 * none it answers so. A run that holds no shares is answered by itself when the ratio is known (C4: `answerAuto`) and told in one line; any other held run is asked
 * once (`askSplitHold`: serialized per run and day, so the 07:30 job and the recorder step cannot both send it) and answers its hold. A
 * failure of the question is logged by it and does not change the answer; a failed read throws. When the owner answered meanwhile and the
 * re-read finds a newer hold, that one is offered to `answerAuto` once too (no loop) before it is asked.
 */
export async function holdStep(deps: DayDeps, run: SplitRunRef, today: ISODate): Promise<HoldStep> {
  const repos = answerRepos(deps)
  const first = await loadSplitHold(repos, run, today)
  if (first.hold === null) return first
  const now = (deps.now ?? (() => new Date()))()
  const answeredAuto = async (hold: HeldSplit, read: HoldStep): Promise<HoldStep | null> => {
    const auto = await answerAuto(repos, run, hold, today, now)
    if (auto === null) return null
    const view = await splitRunView(repos, run, auto)
    await notifyDay(deps, run.id, renderSplitHoldAutoLine(view, langOf(deps.digestLang)), 'split-hold-auto')
    return { hold: null, answers: [...read.answers, auto], splits: read.splits, auto }
  }
  const byItself = await answeredAuto(first.hold, first)
  if (byItself !== null) return byItself
  // `answerAuto` also answers null when the owner answered since the first read: read again, so that a hold that has ended is not returned
  const loaded = await loadSplitHold(repos, run, today)
  if (loaded.hold === null) return loaded
  // A newer hold (the owner's answer ended the first, another split follows) gets the same offer, once: the next job catches any later one
  if (loaded.hold.effectiveOn !== first.hold.effectiveOn) {
    const newer = await answeredAuto(loaded.hold, loaded)
    if (newer !== null) return newer
  }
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

/**
 * The line a held run's morning message is: that it is held for the split and how to answer; sent as its own notice for the run. A VR run
 * gets it once a day (`vr-split-held` day notice, put when the line was recorded); a mean reversion run's line goes out on every run.
 */
export async function sendHeldLine(deps: DayDeps, run: SplitRunRef, hold: HeldSplit, kind: string, today: ISODate = deps.today()): Promise<void> {
  const view = await splitRunView(answerRepos(deps), run, hold)
  const text = renderSplitHoldDigestLine(view, langOf(deps.digestLang))
  if (run.strategy === 'vr') await sendVrNoticeOnce(deps, run.id, today, 'vr-split-held', text)
  else await notifyDay(deps, run.id, text, kind)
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

/**
 * The daily line of each run a split paused, and of each run he paused himself that has a split to answer: once a New York weekday, from
 * 07:30 on. `messagesFollow` says of a ticker whether the caller runs its split events: a run on such a ticker whose pause message is still to
 * be sent gets none, as that message is about to go and counts as the day's line. A line that no chat's feed recorded is not counted, and a run that fails is logged and the others go on.
 */
export async function sendPauseLines(deps: DayDeps, opts: { messagesFollow?: (ticker: string) => boolean } = {}): Promise<void> {
  const now = nyNowOf(deps)
  const weekday = new Date(`${now.today}T12:00:00Z`).getUTCDay()
  if (now.time < '07:30' || weekday === 0 || weekday === 6) return
  const { splitEventRepo } = deps.repos
  for (const run of await liveRuns(deps.repos)) {
    try {
      if (opts.messagesFollow?.(run.ticker) && (await splitEventRepo.listForRun(run.id)).some((e) => e.closedAt === null && e.toldAt === null)) continue
      const text = await pauseLineText(deps.repos, run, now.today, langOf(deps.digestLang))
      if (text === null) continue
      const { claimed, before } = await splitEventRepo.claimPauseLine(run.id, now.today)
      if (!claimed) continue
      const { recorded } = await notifyDay(deps, run.id, text, 'split-pause-line')
      if (recorded === 0) await splitEventRepo.restorePauseLine(run.id, now.today, before)
    } catch (e) {
      console.error('split pause line failed:', { runId: run.id }, String(e))
    }
  }
}
