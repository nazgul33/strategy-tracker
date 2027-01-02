import type { ISODate } from '@st/calendar'
import { langOf } from '@st/telegram/i18n'
import type { PriceSplitRow } from '../domain/repo-types'
import { nyNowOf } from '../domain/ib/order-day'
import { closeThroughAnswers } from '../domain/run-split-prefill'
import type { RunSplitAnswerRow } from '../domain/run-split-types'
import { liveRuns } from '../domain/split-open'
import { pauseLineText } from '../wire/split-pause-line'
import type { CheckedClose } from './close'
import type { DayDeps } from './day'
import { notifyDay } from './notify'

/** A checked close in the terms of `today`, read through the run's answered splits the provider has not recorded (C9). */
export function closeThrough(checked: CheckedClose, read: { answers: RunSplitAnswerRow[]; splits: PriceSplitRow[] }, today: ISODate): CheckedClose {
  return { closeDate: checked.closeDate, close: closeThroughAnswers({ date: checked.closeDate, close: checked.close }, read.answers, read.splits, today) }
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
