import { DomainError } from '@st/core'
import type { BookingDeps } from './booking'
import { parseFeeCents, parseFilledOn, parseSideSharesPrice } from '../fill-fields'
import type { PendingEdit, PendingRepo } from '../repo-types'
import { requireOpenMrRun } from './require-run'
import { withRunLock } from '../run-lock'

/** The format checks of a manual fill: `price` and `fee` are dollar strings; a fee that is absent, null or `''` is null (the automatic fee at booking). */
export function parsePendingEdit(body: any): PendingEdit {
  const { side, shares, price } = parseSideSharesPrice(body)
  const fee = body?.fee === undefined || body.fee === null || body.fee === '' ? null : parseFeeCents(body.fee)
  const filledOn = parseFilledOn(body)
  return { side, shares, price, fee, filledOn }
}

/** The booking deps with the row lookup the surface leaves out. */
export interface PendingEditDeps extends BookingDeps { repos: BookingDeps['repos'] & { pendingRepo: PendingRepo } }

/**
 * Stores the owner's edit on a waiting row, under the row's run lock. The read in `capture_reads` is not touched: `edited` and the decision's
 * `fee_overridden` come from the row against its read. `not-found` (no such row), `not-pending`, `run-closed`, then the format codes of `parsePendingEdit`.
 */
export async function editMrPendingFill(id: number, body: unknown, deps: PendingEditDeps): Promise<void> {
  const repos = deps.repos
  const known = await repos.pendingRepo.get(id)
  if (known === null) throw new DomainError('not-found')
  await withRunLock(known.runId, async () => {
    const row = await repos.pendingRepo.get(id)
    if (row === null) throw new DomainError('not-found')
    if (row.status !== 'pending') throw new DomainError('not-pending')
    await requireOpenMrRun(repos, row.runId)
    if (!(await repos.pendingRepo.update(id, parsePendingEdit(body)))) throw new DomainError('not-pending')
  })
}
