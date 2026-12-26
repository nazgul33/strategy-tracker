import { DomainError } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { BookingDeps, FillRow } from './booking'
import { evidenceOf } from './order-type'
import { isBrokerRow, pendingEvidence, readOf } from '../pending-evidence'
import { rebookMrFillUnlocked } from './recompute'
import type { PendingDecisionPatch, PendingRow } from '../repo-types'
import { decisionOf } from '../vision-records'
import type { DecisionRecord } from '../vision-records-types'

// A replace in place (an `update` or `differs` line with both boxes ticked): the booked `fill` is rebooked to the waiting row's shares, price and
// fee (null: the automatic fee at the run's cost), keeping its id, bucket and date, and carries the order identity of the row's read as a booking of
// the row would store it. The price goes as `formatUsd` writes it (four myriadth digits kept), never as whole cents. `not-last` does not apply: it
// refuses a delete only. The row then flips `confirmed` with its decision (and the keep flag, when asked), in the caller's transaction, and the
// ledger's adjust row says `capture-replace`.
// It rebooks first and flips the row last, so it is atomic only inside the caller's database transaction (`inTransaction`): a row that is no longer waiting
// at the flip throws `pending-not-pending` after the rebook wrote, and only the transaction's rollback undoes that rebook.
// Runs under the caller's run lock and after its `requireOpenMrRun`; it never notifies and never drops the image: the caller passes `cancelledIds` to
// notifyBookingOutcome and calls dropImageIfDone once its lock is released. Sides and tickers match by pairing; a row that does not is refused.
export async function replaceInPlace(row: PendingRow, fill: FillRow, deps: BookingDeps, opts?: { keepImage?: boolean }): Promise<{ cancelledIds: number[] }> {
  const repos = deps.repos
  if (row.status !== 'pending') throw new Error('pending-not-pending')
  if (row.ticker !== fill.ticker) throw new DomainError('ticker-mismatch', 'ticker-mismatch')
  if (row.side !== fill.side) throw new DomainError('invalid-fill')
  const ev = (await pendingEvidence('mr', [row], repos)).get(row.id)
  const read = readOf(ev)
  // A row with no read stores order type `unknown`, as a booking of it does; one edited to the other side than vision read carries no order identity:
  // the read's order is of the other side.
  const order = ev === undefined || ev.side === row.side ? evidenceOf(ev) : null

  const { fill: replaced, cancelledIds } = await rebookMrFillUnlocked(row.runId, {
    fillId: fill.id,
    shares: row.shares,
    priceStr: formatUsd(row.price),
    feeCents: row.fee,
    orderType: order === null ? null : order.type,
    orderPrice: order === null ? null : order.orderPrice,
    orderedShares: order === null ? null : order.orderedShares,
    orderTime: order === null ? null : order.orderTime ?? null,
    ...(isBrokerRow(row) ? { brokerFillId: row.brokerFillId } : {}),
  }, deps, { reason: 'capture-replace' })

  const final = { side: row.side, shares: row.shares, price: row.price, filledOn: replaced.filledOn, fee: replaced.fee }
  const record: DecisionRecord = {
    // The fee booked differs from the one read when the row's own fee (stored by an edit, or none) is not the read's.
    decision: read === undefined ? null : decisionOf(read, row.runId, 'confirmed', final, row.fee !== (read.fee ?? null)),
    keepCaptureId: opts?.keepImage === true && row.captureId != null ? row.captureId : null,
  }
  const edited: PendingDecisionPatch = { ...final, bucketIdx: replaced.bucketIdx }
  if ((await repos.pendingRepo.decide(row.id, 'confirmed', edited, record)) === false) throw new Error('pending-not-pending')
  return { cancelledIds }
}
