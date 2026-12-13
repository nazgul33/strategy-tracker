import type { DecisionRecord, NewVisionDecision, RecordTx, VisionDecisionRepo } from '../src/domain/vision-records-types'

/** What a fake takes for the transaction a real repo writes in: it is never used. */
const NO_TX = {} as RecordTx

/** The part of the shared image store a decision writes: the keep flag, raised by capture id like the real `UPDATE capture_images SET keep = true`. */
export type KeepImages = { captureId: number; keep: boolean }[]

/**
 * What a fake repo does in the one transaction of a real flip: the row's new status (and its patch), the decision, the keep flag. When the decision
 * cannot be written (a test makes the fake decision repo throw) nothing of it is left: the row is put back and the error goes on.
 */
export async function flipWithRecord<P extends { status: string }>(
  row: P, status: P['status'], edited: object | undefined, record: DecisionRecord | undefined,
  records: { visionDecisionRepo: Pick<VisionDecisionRepo, 'insert'> } | undefined, images: KeepImages,
): Promise<void> {
  const saved = { ...row }
  row.status = status
  if (edited) Object.assign(row, edited)
  if (record === undefined) return
  try {
    if (record.decision !== null && records !== undefined) await records.visionDecisionRepo.insert(NO_TX, record.decision)
    if (record.keepCaptureId !== null) for (const i of images) if (i.captureId === record.keepCaptureId) i.keep = true
  } catch (e) {
    Object.assign(row, saved)
    throw e
  }
}

/** The correction repo's `decide`: the flip and every decision, or none of them. */
export async function writeDecisions(decisions: NewVisionDecision[] | undefined, records: { visionDecisionRepo: Pick<VisionDecisionRepo, 'insert'> } | undefined): Promise<void> {
  if (decisions === undefined || records === undefined) return
  for (const d of decisions) await records.visionDecisionRepo.insert(NO_TX, d)
}

/** The record of a decision with no read and no keep: what a caller with nothing to record gives the VR pending repository. */
export const NO_RECORD: DecisionRecord = { decision: null, keepCaptureId: null }
/** One `NO_RECORD` per row of a replace. */
export const noRecords = (rowIds: readonly unknown[]): DecisionRecord[] => rowIds.map(() => NO_RECORD)
