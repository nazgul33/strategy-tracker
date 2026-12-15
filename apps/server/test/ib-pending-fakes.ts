import type { IbClosing, IbFillRepo, IbPendingPatch, IbPendingRepo, IbPendingRow, IbPendingStatus, NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { FAKE_CREATED_AT } from './booking-fakes'
import { linkReads } from '../src/domain/capture-reads'
import type { CaptureReadRepo, DecisionRecord, IntakeReads, NewVisionDecision, RecordTx, VisionDecisionRepo } from '../src/domain/vision-records-types'

/** The part of the shared image store a decision writes: the keep flag, raised by capture id like the real `UPDATE capture_images SET keep = true`. */
export type KeepStore = { captureId: number; keep: boolean }[]

/** The fake vision records an IB decision writes to: its reads and its decisions. */
export type IbRecords = { captureReadRepo: CaptureReadRepo; visionDecisionRepo: VisionDecisionRepo; decisions?: unknown[] }

/**
 * In-memory waiting IB fills. A decision does what the real repo does in one transaction: the flip, the fill (through `ibFillRepo.insert`), the
 * decision and the keep flag; when a step throws, none of them is left, so a test that makes `ibFillRepo.insert` throw leaves the row
 * pending, with no decision and no flag.
 */
export function makeIbPendingFake(ibFillRepo: Pick<IbFillRepo, 'insert' | 'deleteById' | 'get'>, images: KeepStore, records?: IbRecords) {
  const pending: IbPendingRow[] = []
  const checkDecision = (runId: number, d: NewVisionDecision | null) => {
    if (d !== null && d.runId !== runId) throw new Error(`decision of run ${d.runId} given for run ${runId}`)
  }
  const noTx = {} as RecordTx
  /** Writes the decision and raises the keep flag; a screenshot that is gone leaves nothing to keep, and the decision is written all the same. */
  const record = async (r: DecisionRecord) => {
    if (r.decision !== null && records !== undefined) await records.visionDecisionRepo.insert(noTx, r.decision)
    if (r.keepCaptureId !== null) for (const i of images) if (i.captureId === r.keepCaptureId) i.keep = true
  }
  /** The decisions as they are now, put back exactly by the function it answers: a rollback leaves a decision that was there before alone. */
  const savedDecisions = () => {
    const list = records?.decisions
    const saved = list === undefined ? [] : [...list]
    return () => { if (list !== undefined) list.splice(0, list.length, ...saved) }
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
    async confirm(runId: number, id: number, fill: NewIbFill, { record: rec, closing }: { record: DecisionRecord; closing?: IbClosing }) {
      if (fill.runId !== runId) throw new Error(`confirm: fill.runId ${fill.runId} differs from runId ${runId}`)
      checkDecision(runId, rec.decision)
      const r = findPending(runId, id)
      if (!r) return null
      r.status = 'confirmed' // before the first await, so a second confirm started now finds the row decided
      const kept = images.map((i) => i.keep)
      const restoreReviews = savedDecisions()
      try {
        await record(rec)
        return await ibFillRepo.insert(fill, closing) // atomic with its closing, when there is one
      } catch (e) {
        r.status = 'pending'
        restoreReviews()
        images.forEach((i, n) => { i.keep = kept[n]! })
        throw e
      }
    },
    async confirmMany(runId: number, items: { id: number; fill: NewIbFill; decision: NewVisionDecision | null }[], closing?: IbClosing) {
      const foreign = items.find((i) => i.fill.runId !== runId)
      if (foreign !== undefined) throw new Error(`confirmMany: fill.runId ${foreign.fill.runId} differs from runId ${runId}`)
      for (const i of items) checkDecision(runId, i.decision)
      const rows = items.map((i) => findPending(runId, i.id))
      if (rows.some((r) => r === undefined) || new Set(rows).size !== rows.length) return null
      rows.forEach((r) => { r!.status = 'confirmed' }) // before the first await, as in `confirm`
      const ids: number[] = []
      const restoreReviews = savedDecisions()
      try {
        for (const { decision } of items) await record({ decision, keepCaptureId: null })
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
    async writeDay(
      runId: number,
      w: { deleteIds: number[]; confirm: { id: number; fill: NewIbFill; record: DecisionRecord }[]; clear: { id: number; record: DecisionRecord }[] },
      closing?: IbClosing,
    ) {
      const foreign = w.confirm.find((c) => c.fill.runId !== runId)
      if (foreign !== undefined) throw new Error(`writeDay: fill.runId ${foreign.fill.runId} differs from runId ${runId}`)
      const all = [...w.confirm, ...w.clear]
      for (const r of all) checkDecision(runId, r.record.decision)
      const rows = all.map((r) => findPending(runId, r.id))
      if (rows.some((r) => r === undefined) || new Set(rows).size !== rows.length) return null
      for (const id of w.deleteIds) if ((await ibFillRepo.get(runId, id)) === null) return null
      rows.forEach((r) => { r!.status = 'confirmed' }) // before the first await, as in `confirm`
      const ids: number[] = []
      const kept = images.map((i) => i.keep)
      const restoreReviews = savedDecisions()
      try {
        for (const r of all) await record(r.record)
        // The closing goes with the last write, which is atomic with it.
        const closesDelete = w.confirm.length === 0
        for (const [n, id] of w.deleteIds.entries()) await ibFillRepo.deleteById(runId, id, closesDelete && n === w.deleteIds.length - 1 ? closing : undefined)
        for (const [n, c] of w.confirm.entries()) ids.push(await ibFillRepo.insert(c.fill, n === w.confirm.length - 1 ? closing : undefined))
      } catch (e) {
        // The real repo rolls back: the flips, the new fills and the records stored so far. A deleted fill is not put back.
        rows.forEach((r) => { r!.status = 'pending' })
        for (const id of ids) await ibFillRepo.deleteById(runId, id)
        restoreReviews()
        images.forEach((i, n) => { i.keep = kept[n]! })
        throw e
      }
      return ids
    },
    async reject(runId: number, id: number, { record: rec }: { record: DecisionRecord }) {
      checkDecision(runId, rec.decision)
      const r = findPending(runId, id)
      if (!r) return false
      await record(rec)
      r.status = 'rejected'
      return true
    },
    async countPending(runId: number) { return pending.filter((p) => p.runId === runId && p.status === 'pending').length },
    async hasPendingForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId && p.status === 'pending') },
    async hasAnyForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId) },
  } satisfies IbPendingRepo

  return { ibPendingRepo, pending }
}
