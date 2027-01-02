import type { ISODate } from '@st/core'
import { t, type Lang } from '@st/telegram/i18n'
import { todayEt } from '../domain/ny-time'
import type { SplitEventRow, SplitFound } from '../domain/run-split-types'
import { hasQuestion, openSplitDto, type SplitPauseRun } from '../domain/split-open'
import type { SplitPauseRepos } from '../domain/split-pause-types'
import { pauseRatio, splitOf } from './split-hold-text'

type LineState = 'ask' | 'ask-ib' | 'denied-ib' | 'recorded' | 'gone' | 'removed' | 'jump' | 'missing' | 'answered'

/** What a split with a question asks for: IB takes the split or "no split", and after his "no split" one of the two presses. */
function asks(run: SplitPauseRun, found: SplitFound): LineState {
  if (run.strategy !== 'ib') return 'ask'
  return found === 'recorded' ? 'denied-ib' : 'ask-ib'
}

/** What is left to do on the run, as its line names it; null when it gets none. */
async function lineState(
  repos: SplitPauseRepos, run: SplitPauseRun, events: readonly SplitEventRow[], today: ISODate,
): Promise<{ state: LineState; split: { numerator: number | null; denominator: number | null } } | null> {
  // A run he paused himself hears of a question only.
  if (run.pauseCause === null) {
    const split = await openSplitDto(repos, run, today)
    if (split === null || !split.question) return null
    return { state: split.found === 'jump' || split.found === 'missing' ? split.found : asks(run, split.found), split }
  }
  const open = events.find((e) => e.closedAt === null)
  if (open === undefined) {
    const last = events.at(-1)
    return last === undefined ? null : { state: last.closedBy === 'gone' ? 'gone' : 'answered', split: last }
  }
  if (open.found === 'removed' || open.found === 'jump' || open.found === 'missing') return { state: open.found, split: open }
  const answers = await repos.runSplitRepo.listForRun(run.id)
  const corrections = run.strategy === 'ib' ? await repos.ibCorrectionRepo.listForRun(run.id) : []
  if (hasQuestion(run.strategy, splitOf(open), answers, corrections)) return { state: asks(run, open.found), split: open }
  return { state: run.strategy === 'ib' ? 'recorded' : 'answered', split: open }
}

/**
 * The line of the day of a paused run that a split stops; null for any other run. It names the New York day of the pause, but not for a run he
 * paused himself, whose day of pause is not kept.
 */
export async function pauseLineText(repos: SplitPauseRepos, run: SplitPauseRun, today: ISODate, lang: Lang): Promise<string | null> {
  if (run.status !== 'paused') return null
  const events = await repos.splitEventRepo.listForRun(run.id)
  const found = await lineState(repos, run, events, today)
  if (found === null) return null
  const event = events.find((e) => e.closedAt === null) ?? events.at(-1)
  const day = event === undefined ? today : todayEt(new Date(event.openedAt * 1000))
  const since = run.pauseCause === null ? '' : t('split-pause-since', lang, { day })
  return t(`split-pause-line-${found.state}`, lang, { id: run.id, name: run.name, since, ticker: run.ticker, ratio: pauseRatio(found.split, lang) })
}
