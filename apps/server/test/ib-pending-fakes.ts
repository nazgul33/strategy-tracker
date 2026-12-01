import type { IbFillRepo, IbPendingPatch, IbPendingRepo, IbPendingRow, IbPendingStatus, NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { FAKE_CREATED_AT } from './booking-fakes'

/** In-memory waiting IB fills. `confirm` stores its fill through `ibFillRepo.insert`, so a test that makes that throw leaves the row pending. */
export function makeIbPendingFake(ibFillRepo: Pick<IbFillRepo, 'insert' | 'deleteById'>) {
  const pending: IbPendingRow[] = []
  let lastId = 0 // like AUTO_INCREMENT; a row a test pushes by hand with a higher id is respected
  const byDateThenId = (a: IbPendingRow, b: IbPendingRow) => (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : a.id - b.id)
  const findPending = (runId: number, id: number) => pending.find((p) => p.id === id && p.runId === runId && p.status === 'pending')

  const ibPendingRepo = {
    async listForRun(runId: number, status?: IbPendingStatus) {
      return pending.filter((p) => p.runId === runId && (status === undefined || p.status === status)).sort(byDateThenId).map((p) => ({ ...p }))
    },
    async get(runId: number, id: number) { const p = pending.find((x) => x.id === id && x.runId === runId); return p ? { ...p } : null },
    async insertMany(rows: NewIbPending[]) {
      return rows.map((r) => {
        const id = (lastId = Math.max(lastId, ...pending.map((p) => p.id)) + 1)
        pending.push({
          ...r, id, status: 'pending', createdAt: FAKE_CREATED_AT,
          detectedSide: r.side, detectedShares: r.shares, detectedPrice: r.price, detectedFee: r.fee, detectedFilledOn: r.filledOn, detectedAt: FAKE_CREATED_AT,
        })
        return id
      })
    },
    async update(runId: number, id: number, p: IbPendingPatch) {
      const r = findPending(runId, id)
      if (!r) return false
      Object.assign(r, { side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn })
      return true
    },
    async confirm(runId: number, id: number, fill: NewIbFill) {
      if (fill.runId !== runId) throw new Error(`confirm: fill.runId ${fill.runId} differs from runId ${runId}`)
      const r = findPending(runId, id)
      if (!r) return null
      r.status = 'confirmed' // before the first await, so a second confirm started now finds the row decided
      try {
        return await ibFillRepo.insert(fill)
      } catch (e) {
        r.status = 'pending'
        throw e
      }
    },
    async confirmMany(runId: number, items: { id: number; fill: NewIbFill }[]) {
      const foreign = items.find((i) => i.fill.runId !== runId)
      if (foreign !== undefined) throw new Error(`confirmMany: fill.runId ${foreign.fill.runId} differs from runId ${runId}`)
      const rows = items.map((i) => findPending(runId, i.id))
      if (rows.some((r) => r === undefined) || new Set(rows).size !== rows.length) return null
      rows.forEach((r) => { r!.status = 'confirmed' }) // before the first await, as in `confirm`
      const ids: number[] = []
      try {
        for (const { fill } of items) ids.push(await ibFillRepo.insert(fill))
      } catch (e) {
        // The real repo rolls back: the flips and the fills stored so far.
        rows.forEach((r) => { r!.status = 'pending' })
        for (const id of ids) await ibFillRepo.deleteById(runId, id)
        throw e
      }
      return ids
    },
    async reject(runId: number, id: number) { const r = findPending(runId, id); if (!r) return false; r.status = 'rejected'; return true },
    async countPending(runId: number) { return pending.filter((p) => p.runId === runId && p.status === 'pending').length },
    async hasPendingForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId && p.status === 'pending') },
    async hasAnyForCapture(captureId: number) { return pending.some((p) => p.captureId === captureId) },
  } satisfies IbPendingRepo

  return { ibPendingRepo, pending }
}
