import { eq } from 'drizzle-orm'
import type { ISODate } from '@st/core'
import * as s from '../db/schema'
import { insertDecision } from '../db/repos-vision-records'
import type { CaptureReadRow, DecisionRecord, FinalValues, NewVisionDecision, RecordTx } from './vision-records-types'

/** Raises the keep flag of a capture's image; no image (never stored, or already gone) leaves nothing to raise. */
export async function raiseKeep(tx: RecordTx, captureId: number): Promise<void> {
  await tx.update(s.captureImages).set({ keep: true }).where(eq(s.captureImages.captureId, captureId))
}

/**
 * The one writer of a decision: inside the decision's own transaction, for every strategy and for an MR correction applied or dismissed. The row
 * of `vision_reviews` is written whether or not the screenshot is still stored, and `keep` raises the flag of the image when there is one.
 */
export async function freezeDecision(tx: RecordTx, d: NewVisionDecision, keep: boolean): Promise<void> {
  await insertDecision(tx, d)
  if (keep && d.captureId !== null) await raiseKeep(tx, d.captureId)
}

/** What a repository writes next to a row's flip: the decision, when the row has a read, and the keep flag, when it was asked for. */
export async function writeRecord(tx: RecordTx, record: DecisionRecord): Promise<void> {
  if (record.decision !== null) await freezeDecision(tx, record.decision, record.keepCaptureId !== null)
  else if (record.keepCaptureId !== null) await raiseKeep(tx, record.keepCaptureId)
}

export type EditedField = 'side' | 'shares' | 'price' | 'date' | 'fee' | 'orderPrice'

/** The values to compare with a read: a booked fill, or a waiting row as it stands (its fee may be none). */
export type ComparedValues = Omit<FinalValues, 'fee'> & { fee: number | null }

/**
 * The fields of the final values that differ from the read, in the order side, shares, price, date, fee, order price. The date counts only when
 * one was read (a read without a date has the day the intake gave it, which a confirm as it stands keeps). The fee counts only when a fee was
 * read or the owner set one (`feeOverridden`): a feeless read books at the run's cost, which is the system's doing. A final with no order price
 * differs from a read that has one.
 */
export function editedFields(read: CaptureReadRow, final: ComparedValues, feeOverridden: boolean): EditedField[] {
  const out: EditedField[] = []
  if (read.side !== final.side) out.push('side')
  if (read.shares !== final.shares) out.push('shares')
  if (read.price !== final.price) out.push('price')
  if (read.filledOn !== null && read.filledOn !== final.filledOn) out.push('date')
  if ((read.fee !== null || feeOverridden) && read.fee !== final.fee) out.push('fee')
  if ((final.orderPrice ?? null) !== read.orderPrice) out.push('orderPrice')
  return out
}

/** Whether the owner changed any of side, shares, price, date, fee or order price from what was read (spec 2's one rule). */
export function isEditedRead(read: CaptureReadRow, final: ComparedValues, feeOverridden: boolean): boolean {
  return editedFields(read, final, feeOverridden).length > 0
}

/**
 * The decision of a read: what the owner booked (`final`, null for a reject). No order price is ever typed on a waiting row, so the booked one is the
 * read's. `feeOverridden` says the owner's fee input differs from the read fee: typed where none was read, or changed or cleared where one was.
 */
export function decisionOf(read: CaptureReadRow, runId: number, outcome: 'confirmed' | 'rejected', final: Omit<FinalValues, 'orderPrice'> | null, feeOverridden: boolean): NewVisionDecision {
  return {
    readId: read.id, captureId: read.captureId, runId, outcome,
    final: final === null ? null : { ...final, orderPrice: read.orderPrice },
    feeOverridden: outcome === 'confirmed' && feeOverridden,
  }
}

/** What a capture's image is kept or deleted by: the strategy's own checks and the stores they read. */
export interface ImageRuleDeps {
  /** A waiting row of the capture (of the strategy that took it in). */
  liveRows(captureId: number): Promise<boolean>
  /** A set-aside read of the capture is still listed. */
  listedSetAside(captureId: number): Promise<boolean>
  isKept(captureId: number): Promise<boolean>
  /** The capture is marked as a test sample. */
  isSample(captureId: number): Promise<boolean>
  deleteImage(captureId: number): Promise<void>
}

/**
 * The one image rule: a capture's image is deleted when no waiting row points to it, no set-aside read of it is still listed, it is not kept and it
 * is not marked as a sample. Calls, reads and decisions are never deleted with it. The decision is committed already, so a failure here is only
 * logged: the orphan sweep removes the image at the next start.
 */
export async function dropImageIfDone(captureId: number, deps: ImageRuleDeps): Promise<void> {
  try {
    if (await deps.liveRows(captureId)) return
    if (await deps.listedSetAside(captureId)) return
    if (await deps.isKept(captureId)) return
    if (await deps.isSample(captureId)) return
    await deps.deleteImage(captureId)
  } catch (e) {
    console.error('capture image delete failed:', captureId, String(e))
  }
}

/** The stores `imageRuleDeps` reads: what every strategy's repositories already have. */
export interface ImageRuleRepos {
  captureImageRepo: { isKept(captureId: number): Promise<boolean>; isSample(captureId: number): Promise<boolean>; deleteFor(captureId: number): Promise<void> }
  captureReadRepo: { hasListedSetAside(captureId: number, today: ISODate): Promise<boolean> }
}

export const imageRuleDeps = (repos: ImageRuleRepos, today: ISODate, liveRows: (captureId: number) => Promise<boolean>): ImageRuleDeps => ({
  liveRows,
  listedSetAside: (captureId) => repos.captureReadRepo.hasListedSetAside(captureId, today),
  isKept: (captureId) => repos.captureImageRepo.isKept(captureId),
  isSample: (captureId) => repos.captureImageRepo.isSample(captureId),
  deleteImage: (captureId) => repos.captureImageRepo.deleteFor(captureId),
})
