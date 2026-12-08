import type { ISODate } from '@st/core'
import type { IbCorrection, IbPriceSplit } from '@st/strategies/infinite-buying'
import type { PriceSplitRow } from '../repo-types'
import { afterClose, closedOnOf, isAfterClose, type ClosedRun } from './closed'
import type { IbParts } from './load'
import type { IbCorrectionRow } from './repo-types'

export interface IbSplitState {
  effectiveOn: ISODate; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'
  answer: 'split' | 'manual' | 'none' | null; correctionId: number | null
  /** The answer is a split correction whose ratio is not the recorded one: the books are on one ratio and the prices on another. */
  ratioMismatch: boolean
  /** The answer's own ratio when it is a split correction; null for any other answer and for none. */
  answerRatio: { ratioNum: number; ratioDen: number } | null
}

type AnswerKind = 'split' | 'manual' | 'none'
export interface IbSplitAnswer { kind: AnswerKind; id: number; ratioNum: number | null; ratioDen: number | null }

/** A correction of a kind that answers a split (split, manual or no-split) dated exactly `day`. */
export function isSplitAnswerOn<C extends Pick<IbCorrectionRow, 'kind' | 'effectiveOn'>>(c: C, day: ISODate): c is C & { kind: AnswerKind } {
  return c.kind !== 'cash' && c.effectiveOn === day
}

/** The run's answer to a split of `day`: its split, manual or no-split correction dated exactly that day, the one with the highest id when there are several. */
export function splitAnswerOn(corrections: readonly IbCorrectionRow[], day: ISODate): IbSplitAnswer | null {
  let answer: IbSplitAnswer | null = null
  for (const c of corrections) {
    if (!isSplitAnswerOn(c, day)) continue
    if (answer === null || c.id > answer.id) answer = { kind: c.kind, id: c.id, ratioNum: c.ratioNum, ratioDen: c.ratioDen }
  }
  return answer
}

/** The ratio of a split answer when, in lowest terms, it is not the recorded one (6-for-4 is 3-for-2); null for any other answer. */
export function differingRatio(
  answer: IbSplitAnswer | null, recorded: Pick<PriceSplitRow, 'numerator' | 'denominator'>,
): { ratioNum: number; ratioDen: number } | null {
  if (answer === null || answer.kind !== 'split' || answer.ratioNum === null || answer.ratioDen === null) return null
  const same = answer.ratioNum * recorded.denominator === answer.ratioDen * recorded.numerator
  return same ? null : { ratioNum: answer.ratioNum, ratioDen: answer.ratioDen }
}

/** The state `correctionId` is the current answer of, if any. */
export const splitAnsweredBy = (states: readonly IbSplitState[], correctionId: number): IbSplitState | undefined =>
  states.find((s) => s.correctionId === correctionId)

/**
 * The recorded splits of the ticker dated on or after the latest cycle's start, oldest first, each with the run's answer; a closed run's
 * unanswered split dated after its close date is left out.
 */
export function splitStates(parts: Pick<IbParts, 'cycles' | 'priceSplits'> & { run: ClosedRun }, corrections: readonly IbCorrectionRow[]): IbSplitState[] {
  const latest = parts.cycles.at(-1)
  if (latest === undefined) return []
  return parts.priceSplits
    .filter((s) => s.effectiveOn >= latest.startDate && !(afterClose(parts.run, s.effectiveOn) && splitAnswerOn(corrections, s.effectiveOn) === null))
    .sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
    .map((s) => {
      const answer = splitAnswerOn(corrections, s.effectiveOn)
      return {
        effectiveOn: s.effectiveOn, ratioNum: s.numerator, ratioDen: s.denominator, source: s.source,
        answer: answer?.kind ?? null, correctionId: answer?.id ?? null, ratioMismatch: differingRatio(answer, s) !== null,
        answerRatio: answer?.kind === 'split' && answer.ratioNum !== null && answer.ratioDen !== null
          ? { ratioNum: answer.ratioNum, ratioDen: answer.ratioDen } : null,
      }
    })
}

/** One computed split correction per unanswered state. Ids are negative and unique, so they never meet a stored id. */
export function assumedCorrections(states: readonly IbSplitState[]): IbCorrection[] {
  const out: IbCorrection[] = []
  states.forEach((s, n) => {
    if (s.answer === null) out.push({ id: -(n + 1), kind: 'split', effectiveOn: s.effectiveOn, ratioNum: s.ratioNum, ratioDen: s.ratioDen })
  })
  return out
}

/**
 * Every recorded split of the ticker; `adjusted` for a provider's; denied when the run's answer to it is a no-split correction, or, for a
 * closed run (`closedOn`), when the split is dated after the close date and unanswered.
 */
export function priceSplitsOf(priceSplits: readonly PriceSplitRow[], corrections: readonly IbCorrectionRow[], closedOn: ISODate | null): IbPriceSplit[] {
  return priceSplits.map((s) => {
    const answer = splitAnswerOn(corrections, s.effectiveOn)
    return {
      effectiveOn: s.effectiveOn, ratioNum: s.numerator, ratioDen: s.denominator, adjusted: s.source === 'provider',
      denied: (isAfterClose(closedOn, s.effectiveOn) && answer === null) || answer?.kind === 'none',
    }
  })
}
