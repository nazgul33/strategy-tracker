import type { IbClosing, IbFillRepo, IbPendingPatch, IbPendingRepo, IbPendingRow, IbPendingStatus, IbVisionReviewRow, NewIbFill, NewIbPending, NewIbVisionReview } from '../src/domain/ib/repo-types'
import { FAKE_CREATED_AT } from './booking-fakes'
import { linkReads } from '../src/domain/capture-reads'
import type { CaptureReadRepo, IntakeReads, RecordTx } from '../src/domain/vision-records-types'

/** The part of the shared image store a decision writes: the keep flag, raised by capture id like the real `UPDATE capture_images SET keep = true`. */
export type KeepStore = { captureId: number; keep: boolean }[]

/**
 * In-memory waiting IB fills. A decision does what the real repo does in one transaction: the flip, the fill (through `ibFillRepo.insert`), the
 * frozen record and the keep flag; when a step throws, none of them is left, so a test that makes `ibFillRepo.insert` throw leaves the row
 * pending, with no record and no flag.
 */
export function makeIbPendingFake(ibFillRepo: Pick<IbFillRepo, 'insert' | 'deleteById'>, reviews: IbVisionReviewRow[], images: KeepStore, records?: { captureReadRepo: CaptureReadRepo }) {
  const pending: IbPendingRow[] = []
  let lastReviewId = 0
  const checkReview = (runId: number, id: number, r: NewIbVisionReview) => {
    if (r.runId !== runId || r.pendingFillId !== id) throw new Error(`review of run ${r.runId} row ${r.pendingFillId} given for run ${runId} row ${id}`)
  }
  /** Stores the record like the unique index on `pending_fill_id` does: a second one for a row throws. */
  const freeze = (r: NewIbVisionReview, keep: boolean) => {
    // A screenshot that is gone (a discard committed first) leaves nothing to record or keep, as in the real repo.
    if (!images.some((i) => i.captureId === r.captureId)) return
    if (reviews.some((x) => x.pendingFillId === r.pendingFillId)) throw new Error('duplicate pending_fill_id')
    reviews.push({ ...r, id: ++lastReviewId, createdAt: FAKE_CREATED_AT })
    if (keep) for (const i of images) if (i.captureId === r.captureId) i.keep = true
  }
  /** The records as they are now, put back exactly by the function it answers: a rollback leaves a record that was there before the decision alone. */
  const savedReviews = () => {
    const saved = [...reviews]
    return () => { reviews.splice(0, reviews.length, ...saved) }
  }
  let lastId = 0 // like AUTO_INCREMENT; a row a test pushes by hand with a higher id is respected
  const byDateThenId = (a: IbPendingRow, b: IbPendingRow) => (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : a.id - b.id)
  const findPending = (runId: number, id: number) => pending.find((p) => p.id === id && p.runId === runId && p.status === 'pending')

  const ibPendingRepo = {
    async listForRun(runId: number, status?: IbPendingStatus) {
      return pending.filter((p) => p.runId === runId && (status === undefined || p.status === status)).sort(byDateThenId).map((p) => ({ ...p }))
    },
    async get(runId: number, id: number) { const p = pending.find((x) => x.id === id && x.runId === runId); return p ? { ...p } : null },
    async insertMany(rows: NewIbPending[], reads?: IntakeReads) {
      // The shares column is an INT: one row beyond it refuses the whole insert, as the real transaction rolls back.
      if (rows.some((r) => r.shares > 2 ** 31 - 1)) throw new Error('ib pending shares is out of range')
      const ids = rows.map((r) => {
        const id = (lastId = Math.max(lastId, ...pending.map((p) => p.id)) + 1)
        pending.push({
          ...r, id, status: 'pending', orderKind: null, createdAt: FAKE_CREATED_AT,
          detectedSide: r.side, detectedShares: r.shares, detectedPrice: r.price, detectedFee: r.fee, detectedFilledOn: r.filledOn, detectedAt: FAKE_CREATED_AT,
        })
        return id
      })
      if (reads !== undefined && records !== undefined) await records.captureReadRepo.insertMany({} as RecordTx, linkReads('ib', ids, reads))
      return ids
    },
    async update(runId: number, id: number, p: IbPendingPatch) {
      const r = findPending(runId, id)
      if (!r) return false
      Object.assign(r, { side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn, orderKind: p.orderKind })
      return true
    },
    async confirm(runId: number, id: number, fill: NewIbFill, { review, keep, closing }: { review: NewIbVisionReview; keep: boolean; closing?: IbClosing }) {
      if (fill.runId !== runId) throw new Error(`confirm: fill.runId ${fill.runId} differs from runId ${runId}`)
      checkReview(runId, id, review)
      const r = findPending(runId, id)
      if (!r) return null
      r.status = 'confirmed' // before the first await, so a second confirm started now finds the row decided
      const kept = images.map((i) => i.keep)
      const restoreReviews = savedReviews()
      try {
        freeze(review, keep)
        return await ibFillRepo.insert(fill, closing) // atomic with its closing, when there is one
      } catch (e) {
        r.status = 'pending'
        restoreReviews()
        images.forEach((i, n) => { i.keep = kept[n]! })
        throw e
      }
    },
    async confirmMany(runId: number, items: { id: number; fill: NewIbFill; review: NewIbVisionReview }[], closing?: IbClosing) {
      const foreign = items.find((i) => i.fill.runId !== runId)
      if (foreign !== undefined) throw new Error(`confirmMany: fill.runId ${foreign.fill.runId} differs from runId ${runId}`)
      for (const i of items) checkReview(runId, i.id, i.review)
      const rows = items.map((i) => findPending(runId, i.id))
      if (rows.some((r) => r === undefined) || new Set(rows).size !== rows.length) return null
      rows.forEach((r) => { r!.status = 'confirmed' }) // before the first await, as in `confirm`
      const ids: number[] = []
      const restoreReviews = savedReviews()
      try {
        for (const { review } of items) freeze(review, false)
        // The closing goes with the last fill, whose insert is atomic with it; the earlier fills are deleted again below when it fails.
        for (const [n, { fill }] of items.entries()) ids.push(await ibFillRepo.insert(fill, n === items.length - 1 ? closing : undefined))
      } catch (e) {
        // The real repo rolls back: the flips, the fills and the records stored so far.
        rows.forEach((r) => { r!.status = 'pending' })
        for (const id of ids) await ibFillRepo.deleteById(runId, id)
        restoreReviews()
        throw e
      }
      return ids
    },
    async reject(runId: number, id: number, { review, keep }: { review: NewIbVisionReview; keep: boolean }) {
      checkReview(runId, id, review)
      const r = findPending(runId, id)
      if (!r) return false
      freeze(review, keep)
      r.status = 'rejected'
      return true
    },
    async countPending(runId: number) { return pending.filter((p) => p.runId === runId && p.status === 'pending').length },
    async hasPendingForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId && p.status === 'pending') },
    async hasAnyForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId) },
  } satisfies IbPendingRepo

  return { ibPendingRepo, pending }
}
