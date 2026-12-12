import type { RunSplitAnswerRow } from '../run-split-types'
import type { VrCycleRow, VrFillRow } from './repo-types'
import { cycleThroughAnswers, answersAfterCycle } from './split-read'

export interface VrCycleDrift { expectedShares: number; openShares: number }

/** Whether a fill counts against the cycle's ladder and budget: booked after it opened and dated on or after its start. */
export const countsInCycle = (cycle: Pick<VrCycleRow, 'openFillId' | 'startDate'>, f: Pick<VrFillRow, 'id' | 'filledOn'>): boolean =>
  f.id > cycle.openFillId && f.filledOn >= cycle.startDate

/**
 * Whether the book no longer matches the cycle's opening: the shares the book should hold after the cycle's counted fills (`bookShares` less their
 * net) against the shares the cycle opened with. A fill booked later but dated before the start, an opening fill deleted and entered again, or an
 * edited one leaves the two apart. Null when they agree, and while an answer created after the cycle changes the shares (the comparison is not meaningful).
 */
export function cycleDrift(cycle: VrCycleRow, bookShares: number, fills: readonly VrFillRow[], answers: readonly RunSplitAnswerRow[]): VrCycleDrift | null {
  if (answersAfterCycle(cycle, answers).length > 0) return null
  const net = fills.filter((f) => countsInCycle(cycle, f)).reduce((n, f) => n + (f.side === 'buy' ? f.shares : -f.shares), 0)
  const expectedShares = bookShares - net
  const openShares = cycleThroughAnswers(cycle, answers).openShares
  return expectedShares === openShares ? null : { expectedShares, openShares }
}
