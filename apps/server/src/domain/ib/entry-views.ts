import type { ISODate } from '@st/core'
import type { IbDayPlace } from '@st/strategies/infinite-buying'
import { correctionCycleOf, type IbParts } from './load'
import type { IbCorrectionRow, IbCycleRow, IbFillRow } from './repo-types'
import { splitAnsweredBy, type IbSplitState } from './splits'

export interface IbFillDto {
  id: number; side: 'buy' | 'sell'; shares: number; price: bigint; fee: number; filledOn: ISODate; source: 'manual' | 'capture' | 'assumed' | 'broker'
  orderKind: string | null; orderPrice: bigint | null; dayPart: IbDayPlace; createdAt: string; cycleSeq: number
}
export interface IbCorrectionDto {
  id: number; kind: 'split' | 'manual' | 'none' | 'cash'; effectiveOn: ISODate; ratioNum: number | null; ratioDen: number | null; shares: number | null
  avgPrice: bigint | null; amountCents: number | null; note: string | null; createdAt: string; cycleSeq: number
  /** The current answer to a recorded split of the latest cycle: the one correction that can be taken back. */
  answersSplit: boolean
  /** That answer is a split correction whose ratio is not the recorded one. */
  ratioMismatch: boolean
  /** The recorded ratio of the split this correction is the current answer to (any answer, not only a mismatch); null for any other correction. */
  recordedRatio: { ratioNum: number; ratioDen: number } | null
}

/** The cycle a fill belongs to: the last one that opened before the fill was booked. Ascending seq in, so is `cycles`. */
export function cycleOfFill(cycles: readonly IbCycleRow[], fillId: number): IbCycleRow {
  return cycles.filter((c) => c.openFillId < fillId).at(-1) ?? cycles[0]!
}

/** The cycle a correction row belongs to (`correctionCycleOf` over the run's own corrections): by its date, except an end the ended cycle rests on. */
export const cycleOfCorrection = (parts: Pick<IbParts, 'cycles' | 'fills' | 'corrections' | 'reverseChanges'>, c: IbCorrectionRow): IbCycleRow =>
  correctionCycleOf(parts, parts.corrections, c)

export function fillDto(f: IbFillRow, cycles: readonly IbCycleRow[]): IbFillDto {
  return {
    id: f.id, side: f.side, shares: f.shares, price: f.price, fee: f.fee, filledOn: f.filledOn, source: f.source, orderKind: f.orderKind,
    orderPrice: f.orderPrice, dayPart: f.dayPart, createdAt: f.createdAt, cycleSeq: cycleOfFill(cycles, f.id).seq,
  }
}

/**
 * `states`: the run's split states (`splitStates`), read from the same correction rows. `endedStands(day)`: an ended cycle stands on the
 * answer to the split of that day (`cycleEndedBySplit`), so it cannot be taken back and reads `answersSplit: false`.
 */
export function correctionDto(
  c: IbCorrectionRow, parts: Pick<IbParts, 'cycles' | 'fills' | 'corrections' | 'reverseChanges'>, states: readonly IbSplitState[], endedStands: (day: ISODate) => boolean,
): IbCorrectionDto {
  const answered = splitAnsweredBy(states, c.id)
  return {
    id: c.id, kind: c.kind, effectiveOn: c.effectiveOn, ratioNum: c.ratioNum, ratioDen: c.ratioDen, shares: c.shares, avgPrice: c.avgPrice,
    amountCents: c.amountCents, note: c.note, createdAt: c.createdAt, cycleSeq: cycleOfCorrection(parts, c).seq,
    answersSplit: answered !== undefined && !endedStands(answered.effectiveOn), ratioMismatch: answered?.ratioMismatch ?? false,
    recordedRatio: answered === undefined ? null : { ratioNum: answered.ratioNum, ratioDen: answered.ratioDen },
  }
}
