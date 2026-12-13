import { linkReads } from '../src/domain/capture-reads'
import type { CaptureReadRepo, IntakeReads, PendingStrategy, RecordTx } from '../src/domain/vision-records-types'

/** What a fake takes for the transaction a real repo writes in: it is never used. */
const NO_TX = {} as RecordTx

/**
 * The `insertMany(rows, reads)` of a fake pending repo: the rows through `insert` (the fake's own), then the reads linked to the new ids in the
 * fake read repository, when there is one. With none, the reads of an intake are left unwritten.
 */
export function fakeInsertMany<R>(strategy: PendingStrategy, insert: (row: R) => number | Promise<number>, records?: { captureReadRepo: CaptureReadRepo }) {
  return async (rows: R[], reads?: IntakeReads): Promise<number[]> => {
    const ids: number[] = []
    for (const r of rows) ids.push(await insert(r))
    if (reads !== undefined && records !== undefined) await records.captureReadRepo.insertMany(NO_TX, linkReads(strategy, ids, reads))
    return ids
  }
}
