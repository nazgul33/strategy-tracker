import type { HttpRepoSurface } from '../src/http/app'
import type { CaptureImageInsert } from '../src/db/repos-vision'
import type { makeVisionRecordsFake } from './vision-records-fakes'

/** A stored screenshot of the fakes: the bytes, the keep flag and when it was stored. */
export type FakeImage = CaptureImageInsert & { keep: boolean; createdAt?: string; masked?: boolean }

/**
 * The screenshot store of the HTTP fakes. A kept capture is listed for a strategy when it has a decision in `records` whose read's call is of that
 * strategy; `sampleMarked` holds the captures marked as test samples (the real column is `captures.sample_marked_at`).
 */
export function makeVisionFakes(captureImages: FakeImage[], records: ReturnType<typeof makeVisionRecordsFake>) {
  const sampleMarked = new Set<number>()
  const callOf = (captureId: number) => {
    const read = records.reads.find((r) => r.captureId === captureId)
    return read === undefined ? undefined : records.calls.find((c) => c.id === read.visionCallId)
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
    async isSample(captureId: number) { return sampleMarked.has(captureId) },
    async setKeep(captureId: number) { const r = captureImages.find((x) => x.captureId === captureId); if (r) r.keep = true },
    async deleteFor(captureId: number) {
      const i = captureImages.findIndex((x) => x.captureId === captureId)
      if (i >= 0) captureImages.splice(i, 1)
    },
    async discard(captureId: number) {
      const i = captureImages.findIndex((x) => x.captureId === captureId && x.keep)
      if (i < 0) return 'not-found' as const
      if (sampleMarked.has(captureId)) return 'sample-marked' as const
      captureImages.splice(i, 1)
      return 'deleted' as const
    },
    // The kept captures of the strategy that have a decision, newest first, ties by capture id, like the real repo; the limit counts those only.
    async listKept(strategy, limit: number) {
      const newestFirst = (a: FakeImage, b: FakeImage) => ((b.createdAt ?? '') < (a.createdAt ?? '') ? -1 : (b.createdAt ?? '') > (a.createdAt ?? '') ? 1 : b.captureId - a.captureId)
      return captureImages.filter((x) => x.keep && callOf(x.captureId)?.strategy === strategy && records.decisions.some((d) => d.captureId === x.captureId)).sort(newestFirst).slice(0, limit)
        .map((x) => ({
          captureId: x.captureId, mime: x.mime, byteLen: x.byteLen, createdAt: x.createdAt ?? '', model: callOf(x.captureId)!.model, promptVersion: callOf(x.captureId)!.promptVersion,
          masked: x.masked ?? false, sampleMarked: sampleMarked.has(x.captureId),
        }))
    },
    async keptIds(captureIds: number[]) { return new Set<number>(captureImages.filter((x) => x.keep && captureIds.includes(x.captureId)).map((x) => x.captureId)) },
    async existingIds(captureIds: number[]) { return new Set<number>(captureImages.filter((x) => captureIds.includes(x.captureId)).map((x) => x.captureId)) },
  } satisfies HttpRepoSurface['captureImageRepo']
  return { captureImages, sampleMarked, captureImageRepo }
}
