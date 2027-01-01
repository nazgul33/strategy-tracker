import type { ISODate } from '@st/core'
import { t, type Lang } from '@st/telegram/i18n'
import type { SplitRecordedView } from '@st/telegram/splits'
import { normTicker } from '../db/repos-bars'
import { cycleAssumes } from '../domain/ib/split-cycles-rule'
import { differingRatio, splitAnswerOn } from '../domain/ib/splits'
import type { NewPriceSplit, RunStatus } from '../domain/repo-types'
import { answerFor, tradingDayOf } from '../domain/run-split-hold'
import type { RunPauseCause } from '../domain/run-split-types'
import { openSplitDto, type OpenSplitRepos, type PauseStrategy } from '../domain/split-open'

export interface HoldRun {
  id: number; strategy: PauseStrategy; name: string; ticker: string; status: string; pauseCause?: RunPauseCause | null; createdAt?: string
}
export type SplitNoticeHoldRepos = OpenSplitRepos
export type SplitRunGroups = Required<Pick<SplitRecordedView, 'held' | 'paused' | 'answered' | 'answerDiffers'>> & {
  /** The IB runs that nothing above says anything of: the notice groups them by their answer. */
  ib: HoldRun[]
}

/** Whether the IB run answered the split day with a split of another ratio, on a cycle that the split touches. */
async function ibAnswerDiffers(repos: SplitNoticeHoldRepos, runId: number, split: NewPriceSplit): Promise<boolean> {
  const answer = splitAnswerOn(await repos.ibCorrectionRepo.listForRun(runId), split.effectiveOn)
  return differingRatio(answer, split) !== null && cycleAssumes(await repos.ibCycleRepo.latest(runId), split.effectiveOn)
}

/**
 * The active and paused runs of the ticker by what the owner can do: a run with a split open waits for his answer (`held`), or for Resume when
 * it has no question (`paused`), as does a run that a split paused and nothing is open for (an IB one with a differing answer is left in `ib`,
 * to be told of that). The other MR and VR runs answered with the recorded
 * ratio and day (`answered`), or with another ratio or day, or "no split" (he is told to check it); an `auto` answer is named only when it
 * matches. A run that cannot be read is logged, and left out (an IB run: kept in `ib`). With no reads given, only `ib` is filled.
 */
export async function splitRunGroups(
  repos: SplitNoticeHoldRepos | null, runs: readonly HoldRun[], split: NewPriceSplit, i: { today: ISODate; lang: Lang },
): Promise<SplitRunGroups> {
  const out: SplitRunGroups = { held: [], paused: [], answered: [], answerDiffers: [], ib: [] }
  const day = tradingDayOf(split.effectiveOn)
  const ratio = (num: number, den: number): string => t('ratio-split', i.lang, { num, den })
  for (const run of runs) {
    const ib = run.strategy === 'ib'
    if (repos === null) {
      if (ib) out.ib.push(run)
      continue
    }
    try {
      const named = { id: run.id, name: run.name }
      const key = {
        id: run.id, strategy: run.strategy, ticker: normTicker(run.ticker), status: run.status as RunStatus, createdAt: run.createdAt ?? '',
      }
      const open = await openSplitDto(repos, key, i.today)
      if (open !== null) {
        (open.question ? out.held : out.paused).push(named)
        continue
      }
      const stopped = run.status === 'paused' && run.pauseCause === 'split'
      if (ib) {
        // A differing answer is told before Resume: he must not resume on a ratio that the record contradicts.
        if (stopped && !(await ibAnswerDiffers(repos, run.id, split))) out.paused.push(named)
        else out.ib.push(run)
        continue
      }
      const answer = answerFor({ effectiveOn: day }, await repos.runSplitRepo.listForRun(run.id))
      const answered = answer === null || answer.numerator === null || answer.denominator === null ? null : { num: answer.numerator, den: answer.denominator }
      const sameRatio = answered !== null && answered.num * split.denominator === split.numerator * answered.den
      const sameDay = answer?.effectiveOn === day
      // an auto answer holds no shares to scale: with no ratio it claims nothing about it and stands
      const stands = answer !== null && (answer.kind === 'auto'
        ? answered === null || (sameRatio && sameDay)
        : answer.kind !== 'none' && sameRatio && sameDay)
      if (answer !== null && answer.kind !== 'auto' && !stands) {
        const suffix = (d: string): string => (sameDay ? '' : ` (${d})`)
        out.answerDiffers.push({
          run: named,
          answered: (answer.kind === 'none' || answered === null ? t('split-recorded-no-split', i.lang) : ratio(answered.num, answered.den)) + suffix(answer.effectiveOn),
          recorded: ratio(split.numerator, split.denominator) + suffix(day),
        })
      } else if (stopped) {
        out.paused.push(named)
      } else if (stands) {
        out.answered.push(named)
      }
    } catch (e) {
      console.error('[splits] split notice: the open split of a run could not be read:', run.id, normTicker(split.ticker), split.effectiveOn, String(e))
      if (ib) out.ib.push(run)
    }
  }
  return out
}
