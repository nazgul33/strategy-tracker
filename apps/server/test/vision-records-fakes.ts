import type {
  CaptureReadPatch, CaptureReadRepo, CaptureReadRow, NewCaptureRead, NewVisionCall, NewVisionDecision, PendingStrategy, RecordTx,
  VisionCallRepo, VisionCallRow, VisionDecisionRepo, VisionDecisionRow,
} from '../src/domain/vision-records-types'
import { FAKE_CREATED_AT } from './booking-fakes'

/** What a fake takes for the transaction a real repo writes in: it is never used. */
export const FAKE_TX = {} as RecordTx

/**
 * In-memory vision calls, reads and decisions with the real repos' surface. `captureRuns` says which run each capture belongs to (the real
 * `listSetAside` joins `captures`); a test fills it.
 */
export function makeVisionRecordsFake(captureRuns: Map<number, number> = new Map()) {
  const calls: VisionCallRow[] = []
  const reads: CaptureReadRow[] = []
  const decisions: VisionDecisionRow[] = []
  let lastCall = 0
  let lastRead = 0
  let lastDecision = 0

  const visionCallRepo: VisionCallRepo = {
    async insert(a: RecordTx | NewVisionCall, b?: NewVisionCall) {
      const c = (b ?? a) as NewVisionCall
      const id = ++lastCall
      calls.push({ ...c, invalid: c.invalid ?? 0, id, calledAt: FAKE_CREATED_AT })
      return id
    },
    async get(id) {
      const c = calls.find((x) => x.id === id)
      return c === undefined ? null : { ...c }
    },
  }

  const taken = (strategy: PendingStrategy | null, id: number | null, except?: number) =>
    strategy !== null && id !== null && reads.some((r) => r.pendingStrategy === strategy && r.pendingId === id && r.id !== except)

  const captureReadRepo: CaptureReadRepo = {
    /** All or none, like the real transaction: a read of a (strategy, pending id) pair that is taken refuses the whole batch. */
    async insertMany(a: RecordTx | NewCaptureRead[], b?: NewCaptureRead[]) {
      const batch = (b ?? a) as NewCaptureRead[]
      const seen = new Set<string>()
      for (const r of batch) {
        const key = `${r.pendingStrategy}:${r.pendingId}`
        if (taken(r.pendingStrategy, r.pendingId) || (r.pendingStrategy !== null && r.pendingId !== null && seen.has(key))) throw new Error(`duplicate pending read ${key}`)
        seen.add(key)
      }
      return batch.map((r) => {
        const id = ++lastRead
        reads.push({ ...r, id, legacy: r.legacy ?? false, sampleExpected: false, createdAt: FAKE_CREATED_AT })
        return id
      })
    },
    async get(id) {
      const r = reads.find((x) => x.id === id)
      return r === undefined ? null : { ...r }
    },
    async forPending(strategy, ids) {
      return new Map(reads.filter((r) => r.pendingStrategy === strategy && r.pendingId !== null && ids.includes(r.pendingId)).map((r) => [r.pendingId!, { ...r }]))
    },
    async listForCaptures(ids) {
      return reads.filter((r) => r.captureId !== null && ids.includes(r.captureId)).sort((a, b) => a.id - b.id).map((r) => ({ ...r }))
    },
    async listForCall(visionCallId) {
      return reads.filter((r) => r.visionCallId === visionCallId).sort((a, b) => a.id - b.id).map((r) => ({ ...r }))
    },
    async listSetAside(runId, today) {
      const newest = new Map<number, number>()
      for (const r of reads) if (r.captureId !== null) newest.set(r.captureId, Math.max(newest.get(r.captureId) ?? 0, r.visionCallId))
      return reads
        .filter((r) => r.disposition === 'set-aside' && r.captureId !== null && captureRuns.get(r.captureId) === runId
          && r.setAsideUntil !== null && r.setAsideUntil >= today && newest.get(r.captureId) === r.visionCallId)
        .sort((a, b) => a.id - b.id).map((r) => ({ ...r }))
    },
    async hasListedSetAside(captureId, today) {
      const newest = Math.max(0, ...reads.filter((r) => r.captureId === captureId).map((r) => r.visionCallId))
      return reads.some((r) => r.captureId === captureId && r.visionCallId === newest && r.disposition === 'set-aside' && r.setAsideUntil !== null && r.setAsideUntil >= today)
    },
    async forCorrection(correctionId) {
      return reads.filter((r) => r.correctionId === correctionId).sort((a, b) => a.id - b.id).map((r) => ({ ...r }))
    },
    async update(_tx: RecordTx, id: number, patch: CaptureReadPatch) {
      const r = reads.find((x) => x.id === id)
      if (r === undefined) return
      const next = { ...r, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) }
      if (taken(next.pendingStrategy, next.pendingId, id)) throw new Error(`duplicate pending read ${next.pendingStrategy}:${next.pendingId}`)
      Object.assign(r, next)
    },
  }

  const visionDecisionRepo: VisionDecisionRepo = {
    async insert(_tx: RecordTx, d: NewVisionDecision) {
      const id = ++lastDecision
      decisions.push({ ...d, id, decidedAt: FAKE_CREATED_AT, final: d.final === null ? null : { ...d.final, orderPrice: d.final.orderPrice ?? null } })
      return id
    },
    async latestForReads(ids) {
      const out = new Map<number, VisionDecisionRow>()
      for (const d of [...decisions].sort((a, b) => a.id - b.id)) if (ids.includes(d.readId)) out.set(d.readId, { ...d })
      return out
    },
  }

  return { calls, reads, decisions, captureRuns, visionCallRepo, captureReadRepo, visionDecisionRepo }
}
