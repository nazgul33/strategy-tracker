import type { ISODate } from '@st/core'
import { t, type Lang } from '@st/telegram/i18n'
import type { SplitRecordedView } from '@st/telegram/splits'
import { normTicker } from '../db/repos-bars'
import type { NewPriceSplit } from '../domain/repo-types'
import { answerFor, loadSplitHold, tradingDayOf, type SplitHoldRepos } from '../domain/run-split-hold'

export interface HoldRun { id: number; name: string; ticker: string; status: string; createdAt?: string }
export type SplitNoticeHoldRepos = SplitHoldRepos
export type MrVrSplitGroups = Required<Pick<SplitRecordedView, 'held' | 'answered' | 'answerDiffers'>>

/**
 * The active and paused MR and VR runs of the ticker, by what they do with the recorded split: held (until the owner answers), answered with
 * the recorded ratio and day (the answer stands), or answered with another ratio or day, or "no split" (the owner is told to check it). An
 * `auto` answer is named only when it matches. A run whose hold cannot be read is logged and left out.
 */
export async function mrVrSplitGroups(
  repos: SplitNoticeHoldRepos, runs: readonly HoldRun[], split: NewPriceSplit, i: { today: ISODate; lang: Lang },
): Promise<MrVrSplitGroups> {
  const out: MrVrSplitGroups = { held: [], answered: [], answerDiffers: [] }
  const day = tradingDayOf(split.effectiveOn)
  const ratio = (num: number, den: number): string => t('ratio-split', i.lang, { num, den })
  for (const run of runs) {
    try {
      const { hold, answers } = await loadSplitHold(
        repos, { id: run.id, ticker: normTicker(run.ticker), status: run.status as 'active' | 'paused' | 'closed', createdAt: run.createdAt ?? '' }, i.today,
      )
      const named = { id: run.id, name: run.name }
      if (hold !== null) {
        out.held.push(named)
        continue
      }
      const answer = answerFor({ effectiveOn: day }, answers)
      if (answer === null) continue
      const answered = answer.numerator === null || answer.denominator === null ? null : { num: answer.numerator, den: answer.denominator }
      const sameRatio = answered !== null && answered.num * split.denominator === split.numerator * answered.den
      const sameDay = answer.effectiveOn === day
      if (answer.kind === 'auto') {
        // an auto answer holds no shares to scale: with no ratio it claims nothing about it and stands
        if (answered === null || (sameRatio && sameDay)) out.answered.push(named)
      } else if (answer.kind !== 'none' && sameRatio && sameDay) {
        out.answered.push(named)
      } else {
        const suffix = (d: string): string => (sameDay ? '' : ` (${d})`)
        out.answerDiffers.push({
          run: named,
          answered: (answer.kind === 'none' || answered === null ? t('split-recorded-no-split', i.lang) : ratio(answered.num, answered.den)) + suffix(answer.effectiveOn),
          recorded: ratio(split.numerator, split.denominator) + suffix(day),
        })
      }
    } catch (e) {
      console.error('[splits] split notice: the split hold of a run could not be read:', run.id, normTicker(split.ticker), split.effectiveOn, String(e))
    }
  }
  return out
}
