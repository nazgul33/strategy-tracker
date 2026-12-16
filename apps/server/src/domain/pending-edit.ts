import { DomainError, isIsoDate, parseUsd } from '@st/core'
import { centsFromUsd } from '@st/core/money'
import type { BookingDeps } from './booking'
import { isInt32 } from './int32'
import type { PendingEdit, PendingRepo } from './repo-types'
import { requireOpenRun } from './require-run'
import { withRunLock } from './run-lock'

const MIN_DATE = '1970-01-01'

function usd(v: unknown, code: string): bigint {
  if (typeof v !== 'string') throw new DomainError(code)
  try {
    return parseUsd(v)
  } catch {
    throw new DomainError(code)
  }
}

/** The format checks of a manual fill: `price` and `fee` are dollar strings; a fee that is absent, null or `''` is null (the automatic fee at booking). */
export function parsePendingEdit(body: any): PendingEdit {
  const side = body?.side
  if (side !== 'buy' && side !== 'sell') throw new DomainError('invalid-side')
  const shares = body?.shares
  if (!isInt32(shares) || shares <= 0) throw new DomainError('invalid-shares')
  const price = usd(body?.price, 'invalid-price')
  if (price <= 0n || price > BigInt(Number.MAX_SAFE_INTEGER)) throw new DomainError('invalid-price')
  let fee: number | null = null
  if (!(body?.fee === undefined || body.fee === null || body.fee === '')) {
    const v = usd(body.fee, 'invalid-fee')
    if (v < 0n) throw new DomainError('invalid-fee')
    fee = centsFromUsd(v)
    if (!isInt32(fee)) throw new DomainError('invalid-fee')
  }
  if (!isIsoDate(body?.filledOn) || body.filledOn < MIN_DATE) throw new DomainError('invalid-date')
  return { side, shares, price, fee, filledOn: body.filledOn }
}

/** The booking deps with the row lookup the surface leaves out. */
export interface PendingEditDeps extends BookingDeps { repos: BookingDeps['repos'] & { pendingRepo: PendingRepo } }

/**
 * Stores the owner's edit on a waiting row, under the row's run lock. The read in `capture_reads` is not touched: `edited` and the decision's
 * `fee_overridden` come from the row against its read. `not-found` (no such row), `not-pending`, `run-closed`, then the format codes of `parsePendingEdit`.
 */
export async function editPendingFill(id: number, body: unknown, deps: PendingEditDeps): Promise<void> {
  const repos = deps.repos
  const known = await repos.pendingRepo.get(id)
  if (known === null) throw new DomainError('not-found')
  await withRunLock(known.runId, async () => {
    const row = await repos.pendingRepo.get(id)
    if (row === null) throw new DomainError('not-found')
    if (row.status !== 'pending') throw new DomainError('not-pending')
    await requireOpenRun(repos, row.runId)
    if (!(await repos.pendingRepo.update(id, parsePendingEdit(body)))) throw new DomainError('not-pending')
  })
}
