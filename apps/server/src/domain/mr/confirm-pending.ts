import { DomainError, parseUsd, type ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import { bookUnlocked, finalFeeCents, type BookingDeps, type BucketIntent, type FillBookingDeps } from './booking'
import type { PendingRow, RunRow } from '../repo-types'
import { withRunLock } from '../run-lock'
import { requireOpenMrRun } from './require-run'
import { notifyBookingOutcome, type BookedOutcome } from './booking-notify'
import { evidenceOf } from './order-type'
import { isBrokerRow, pendingEvidence, readOf } from '../pending-evidence'
import { decisionOf, dropImageIfDone, imageRuleDeps } from '../vision-records'
import type { DecisionRecord } from '../vision-records-types'

// Operator corrections to what the vision model read. feeCents: null recomputes the
// fee from the run's costPpm; undefined keeps the fee captured on the pending row.
// bucketIdx forces the bucket: a sell books there, a buy is added to that held bucket or starts that empty one (null/undefined = automatic).
export interface ConfirmOverrides {
  shares?: number
  price?: string
  filledOn?: ISODate
  side?: 'buy' | 'sell'
  feeCents?: number | null
  bucketIdx?: number | null
  // A buy's reading of bucketIdx on the page ('start' an empty bucket, 'add' to a held one); a changed bucket refuses bucket-changed. Absent = no check.
  bucketIntent?: BucketIntent | null
}

// When the operator asks to keep the screenshot, the keep flag is raised in the same transaction as the row's flip
// and its decision (`pendingRepo.decide` with a record), once the booking has passed every refusal, right before
// its first write, so a refused confirm writes nothing, the flag included:
// - A decision that cannot be written leaves the row pending, the image unkept and nothing booked: the confirm fails as a whole
//   and the operator retries.
// - A booking refusal (invalid-bucket, bucket-not-found, bucket-not-held,
//   bucket-not-mergeable, bucket-changed, too-many-shares, no-empty-bucket, no-bucket-for-sell, choose-bucket,
//   invalid-fill-date, fill-date-in-future) comes before the flip: the row stays pending and
//   the image unkept, so a later confirm or reject decides the keep.
// A row with no read (one from before reads were recorded) has no decision to write; a requested keep is still raised.
// After the booking the image goes if nothing keeps it (`dropImageIfDone`); a failure there is only logged.
export async function confirmMrPendingFill(pendingId: number, overrides: ConfirmOverrides | null, deps: FillBookingDeps, opts?: { keepImage?: boolean }): Promise<void> {
  const repos = deps.repos
  // Only a peek to learn which run this pending belongs to; everything that
  // reads and writes state happens inside the lock, where the row is re-read.
  const known = (await repos.pendingRepo.listPending()).find((p) => p.id === pendingId)
  if (!known) throw new Error('pending-not-found-or-not-pending')
  if (overrides?.side !== undefined && overrides.side !== 'buy' && overrides.side !== 'sell') throw new Error('invalid-side')
  const typedFee = overrides?.feeCents
  if (typedFee !== undefined && typedFee !== null && !(Number.isInteger(typedFee) && typedFee >= 0)) throw new Error('invalid-fee')

  // bookUnlocked, not runMrBooking: the lock is not reentrant.
  const { outcome, captureId } = await withRunLock(known.runId, async () => {
    const pendingList = await repos.pendingRepo.listPending()
    const pending = pendingList.find((p) => p.id === pendingId)
    if (!pending) throw new Error('pending-not-found-or-not-pending')

    // a closed run is a record: its rows can be rejected, not booked
    const run = await requireOpenMrRun(repos, pending.runId)
    return { outcome: await confirmMrPendingUnlocked(pending, run, overrides, deps, opts), captureId: pending.captureId }
  })
  if (captureId != null) await dropImageIfDone(captureId, imageRuleDeps(repos, deps.today, (id) => repos.pendingRepo.hasLiveForCapture(id)))
  await notifyBookingOutcome(known.runId, outcome, deps)
}

// The core of confirmMrPendingFill, for a caller that holds the run's lock and has read `pending` and the open `run` under it (the lock is not reentrant).
// It books the row and writes its decision; the image drop and the notices belong to the caller, after its lock is released.
// `ticker-mismatch` is a DomainError whose message is its kind too, so the route and the Telegram texts read it as before.
export async function confirmMrPendingUnlocked(pending: PendingRow, run: RunRow, overrides: ConfirmOverrides | null, deps: BookingDeps, opts?: { keepImage?: boolean }): Promise<BookedOutcome> {
  const repos = deps.repos
  if (pending.ticker !== run.ticker) throw new DomainError('ticker-mismatch', 'ticker-mismatch')
  const typedFee = overrides?.feeCents
  const priceStr = overrides?.price ?? formatUsd(pending.price)
  const shares = overrides?.shares ?? pending.shares
  const filledOn = overrides?.filledOn ?? pending.filledOn

  const side = overrides?.side ?? pending.side
  const feeCents: number | null = typedFee !== undefined ? typedFee : pending.fee
  const price = parseUsd(priceStr)
  const ev = (await pendingEvidence('mr', [pending], repos)).get(pending.id)
  const read = readOf(ev)
  // The fee booked with differs from the one read: typed or cleared in the overrides, or stored by an edit of the row (`typedFee` undefined: the row's own fee stands).
  const feeOverridden = feeCents !== (read?.fee ?? null)
  const keepCaptureId = opts?.keepImage === true && pending.captureId != null ? pending.captureId : null
  const record: DecisionRecord = {
    decision: read === undefined ? null : decisionOf(read, pending.runId, 'confirmed', { side, shares, price, filledOn, fee: finalFeeCents(run, price, shares, feeCents) }, feeOverridden),
    keepCaptureId,
  }
  return bookUnlocked({
    runId: pending.runId,
    side,
    shares,
    priceStr,
    feeCents,
    filledOn,
    pendingId: pending.id,
    // A broker row books as source 'broker' with its broker fill id; its evidence is the broker's order, and it writes no decision (no read).
    ...(isBrokerRow(pending) ? { source: 'broker' as const, brokerFillId: pending.brokerFillId } : { source: 'capture' as const }),
    record,
    bucketIdx: overrides?.bucketIdx ?? null,
    bucketIntent: overrides?.bucketIntent ?? null,
    // A sell keeps its evidence; a buy keeps it for the identity match only while it is the side vision read (the row's own side may be an edit's): a sell edited to a buy keeps none.
    order: side === 'sell' || side === (ev?.side ?? pending.side) ? evidenceOf(ev) : undefined,
  }, deps)
}

// Resolves false when the row is missing or already handled (the HTTP caller
// answers 409, the Telegram caller answers "Already handled"). The flip runs
// under the run lock; the image drop follows the lock and is idempotent, so two
// siblings resolving at once may both try it harmlessly (the keep is part of the flip). The flip, the decision (`rejected`) and a requested keep are
// one transaction: a decision that cannot be written leaves the row pending and the
// reject fails as a whole.
export async function rejectMrPendingFill(pendingId: number, deps: Pick<BookingDeps, 'repos' | 'today'>, opts?: { keepImage?: boolean }): Promise<boolean> {
  const repos = deps.repos
  // Only a peek to learn the run; the row is re-read inside the lock.
  const known = (await repos.pendingRepo.listPending()).find((p) => p.id === pendingId)
  if (!known) return false

  const decided = await withRunLock(known.runId, async () => {
    const pending = (await repos.pendingRepo.listPending()).find((p) => p.id === pendingId)
    if (!pending) return null
    const read = readOf((await pendingEvidence('mr', [pending], repos)).get(pendingId))
    const record: DecisionRecord = {
      decision: read === undefined ? null : decisionOf(read, pending.runId, 'rejected', null, false),
      keepCaptureId: opts?.keepImage === true && pending.captureId != null ? pending.captureId : null,
    }
    if ((await repos.pendingRepo.decide(pendingId, 'rejected', undefined, record)) === false) return null
    return { captureId: pending.captureId }
  })
  if (decided === null) return false
  if (decided.captureId != null) await dropImageIfDone(decided.captureId, imageRuleDeps(repos, deps.today, (id) => repos.pendingRepo.hasLiveForCapture(id)))
  return true
}
