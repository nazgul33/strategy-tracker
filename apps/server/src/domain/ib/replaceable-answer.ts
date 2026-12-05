import { cycleEndedBySplit } from './cycles'
import type { IbParts } from './load'
import type { IbCorrectionRow } from './repo-types'

/**
 * A split, manual or no-split correction dated the entered day inside the run's latest cycle (not before its start, the latest cycle not
 * ended) that no ended cycle stands on (`cycleEndedBySplit`: the answer the previous cycle ended on). Anything else is locked.
 */
export function replaceableAnswer(parts: IbParts, answer: IbCorrectionRow, ended: boolean): boolean {
  const latest = parts.cycles.at(-1)
  if (latest === undefined || ended || answer.kind === 'cash' || answer.effectiveOn < latest.startDate) return false
  return cycleEndedBySplit(parts, answer.effectiveOn) === null
}
