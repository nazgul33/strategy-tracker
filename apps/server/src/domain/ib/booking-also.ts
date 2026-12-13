import { DomainError } from '@st/core'
import { withRunLock } from '../run-lock'
import { bookIbFillsLocked, type IbBookDeps } from './booking'
import type { IbRunRow } from './repo-types'
import type { IbWriteAccept } from './write-errors'

/** The most other fills one add takes with it. */
export const ALSO_FILLS_MAX = 20

/**
 * The `alsoFills` of a typed fill's add: the day's other fills the owner books with it. Null when the body has none (absent, null or an empty list:
 * the plain add); else the bodies, each with the main fill's date when it has none of its own. `invalid-body` for a list that is no array, one over
 * `ALSO_FILLS_MAX` or an entry that is no object; the entries' own fields are read as a typed fill's (`parseIbFill`).
 */
export function alsoFillsOf(body: unknown): Record<string, unknown>[] | null {
  const list = (body as { alsoFills?: unknown } | null)?.alsoFills
  if (list === undefined || list === null) return null
  if (!Array.isArray(list) || list.length > ALSO_FILLS_MAX) throw new DomainError('invalid-body')
  if (list.length === 0) return null
  const filledOn = (body as { filledOn?: unknown }).filledOn
  return list.map((f) => {
    if (typeof f !== 'object' || f === null || Array.isArray(f)) throw new DomainError('invalid-body')
    return { ...f, filledOn: (f as { filledOn?: unknown }).filledOn ?? filledOn }
  })
}

/**
 * A typed fill's add with the day's other fills, booked as one write under the run lock (`bookIbFillsLocked`): the books and the cycle end are
 * checked on the whole set, applied in day order (place, then id: the main fill first, then the others in the order given), and every fill
 * is stored in one transaction with the closing of an accepted end, or none is. The ids: the main fill's, then the others'; `endedCycle`: the
 * closing was written. The set may end the cycle only on the morning after the main fill's day (`endsNextDay`), the day the fills are dated.
 */
export function addIbFillWithOthers(run: IbRunRow, body: unknown, others: Record<string, unknown>[], deps: IbBookDeps, accept: IbWriteAccept = {}): Promise<{ id: number; alsoIds: number[]; endedCycle: boolean }> {
  return withRunLock(run.id, async () => {
    const fills = [body, ...others].map((b) => ({ body: b, orderPrice: null }))
    let endedCycle = false
    const ids = (await bookIbFillsLocked(run, fills, {
      source: 'manual', acceptCycleEnd: accept.acceptCycleEnd, refuseEarlyLoss: true, acceptEarlyLoss: accept.acceptEarlyLoss, endsNextDay: true,
      store: (rows, closing) => { endedCycle = closing !== undefined; return deps.repos.ibFillRepo.insertMany(run.id, rows, closing) },
    }, deps))!
    return { id: ids[0]!, alsoIds: ids.slice(1), endedCycle }
  })
}
