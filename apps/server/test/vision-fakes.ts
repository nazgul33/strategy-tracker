import type { HttpRepoSurface } from '../src/http/app'
import type { CaptureImageInsert } from '../src/db/repos-vision'
import type { VisionReviewRow } from '../src/domain/vision-review'

/**
 * The screenshot store and the mean reversion records of the HTTP fakes. `ibRecords` reads the IB records on every call: IB's own fakes are made
 * after the image store, which they share.
 */
export function makeVisionFakes(ibRecords: () => { captureId: number }[]) {
  const captureImages: Array<CaptureImageInsert & { keep: boolean; createdAt?: string }> = []
  const keptWithRecords = (records: { captureId: number }[], limit: number) => {
    const newestFirst = (a: (typeof captureImages)[number], b: (typeof captureImages)[number]) => ((b.createdAt ?? '') < (a.createdAt ?? '') ? -1 : (b.createdAt ?? '') > (a.createdAt ?? '') ? 1 : b.captureId - a.captureId)
    return captureImages.filter((x) => x.keep && records.some((v) => v.captureId === x.captureId)).sort(newestFirst).slice(0, limit)
      .map((x) => ({ captureId: x.captureId, mime: x.mime, byteLen: x.byteLen, createdAt: x.createdAt ?? '' }))
  }
  const captureImageRepo = {
    async insertIgnore(row) {
      if (captureImages.some((x) => x.captureId === row.captureId)) return false
      captureImages.push({ ...row, keep: false })
      return true
    },
    async getBytes(captureId: number) {
      const r = captureImages.find((x) => x.captureId === captureId)
      return r ? { mime: r.mime, bytes: r.bytes } : null
    },
    async isKept(captureId: number) { return captureImages.some((x) => x.captureId === captureId && x.keep) },
    async setKeep(captureId: number) { const r = captureImages.find((x) => x.captureId === captureId); if (r) r.keep = true },
    async deleteFor(captureId: number) {
      const i = captureImages.findIndex((x) => x.captureId === captureId)
      if (i >= 0) captureImages.splice(i, 1)
    },
    async discard(captureId: number) {
      const i = captureImages.findIndex((x) => x.captureId === captureId && x.keep)
      if (i < 0 || !visionReviews.some((v) => v.captureId === captureId)) return false
      captureImages.splice(i, 1)
      for (let j = visionReviews.length - 1; j >= 0; j--) if (visionReviews[j]!.captureId === captureId) visionReviews.splice(j, 1)
      return true
    },
    // The kept captures that have a record of the strategy, newest first, ties by capture id, like the real repo; the limit counts those only.
    async listKept(limit: number) { return keptWithRecords(visionReviews, limit) },
    async listKeptIb(limit: number) { return keptWithRecords(ibRecords(), limit) },
    async keptIds(captureIds: number[]) { return new Set<number>(captureImages.filter((x) => x.keep && captureIds.includes(x.captureId)).map((x) => x.captureId)) },
    async existingIds(captureIds: number[]) { return new Set<number>(captureImages.filter((x) => captureIds.includes(x.captureId)).map((x) => x.captureId)) },
  } satisfies HttpRepoSurface['captureImageRepo']
  const visionReviews: VisionReviewRow[] = []
  const visionReviewRepo = {
    async insertIgnore(row) {
      if (visionReviews.some((x) => x.pendingFillId === row.pendingFillId)) return
      visionReviews.push({ id: visionReviews.length + 1, createdAt: '', ...row })
    },
    async listForCaptures(captureIds: number[]) { return visionReviews.filter((x) => captureIds.includes(x.captureId)) },
    async deleteFor(captureId: number) {
      for (let i = visionReviews.length - 1; i >= 0; i--) if (visionReviews[i]!.captureId === captureId) visionReviews.splice(i, 1)
    },
  } satisfies HttpRepoSurface['visionReviewRepo']
  return { captureImages, visionReviews, captureImageRepo, visionReviewRepo }
}
