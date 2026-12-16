import { VrPendingChangedError, type VrDayWrite, type VrFillRepo, type VrFillRow, type VrPendingRow } from '../src/domain/vr/repo-types'
import type { DecisionRecord, NewVisionDecision } from '../src/domain/vision-records-types'

/** What the fake `writeDay` shares with the rest of `makeVrFakes`. */
export interface WriteDayParts {
  fills: VrFillRow[]
  vrFillRepo: Pick<VrFillRepo, 'insert' | 'deleteById'>
  findPending(runId: number, id: number): VrPendingRow | undefined
  checkDecision(runId: number, d: NewVisionDecision | null): void
  writeRec(rec: DecisionRecord): Promise<void>
  snapshot(): () => void
}

/**
 * The fake of `vrPendingRepo.writeDay`: every check comes before the first write, and a record that cannot be written puts the fills, the stamps and the
 * decisions back, as the database transaction does. A row not waiting, listed twice, or a fill that is gone is `VrPendingChangedError`.
 */
export function makeWriteDay(p: WriteDayParts) {
  return async function writeDay({ runId, confirm, deleteFillIds, clear, stamp }: VrDayWrite): Promise<number[]> {
    if (confirm.some((c) => c.fill.runId !== runId)) throw new Error(`writeDay: a fill of another run than ${runId}`)
    const all = [...confirm, ...clear]
    for (const r of all) p.checkDecision(runId, r.record.decision)
    const rowIds = all.map((r) => r.rowId)
    const mine = (id: number) => p.fills.some((f) => f.id === id && f.runId === runId)
    if (new Set(rowIds).size !== rowIds.length || new Set(deleteFillIds).size !== deleteFillIds.length) throw new VrPendingChangedError()
    if (rowIds.some((id) => !p.findPending(runId, id)) || deleteFillIds.some((id) => !mine(id)) || stamp.some((s) => !mine(s.fillId) || deleteFillIds.includes(s.fillId))) {
      throw new VrPendingChangedError()
    }
    const savedFills = p.fills.map((f) => ({ ...f }))
    const restoreRecords = p.snapshot()
    const ids: number[] = []
    try {
      for (const id of deleteFillIds) await p.vrFillRepo.deleteById(runId, id)
      for (const c of confirm) ids.push(await p.vrFillRepo.insert(c.fill))
      for (const { fillId, ...identity } of stamp) Object.assign(p.fills.find((f) => f.id === fillId)!, identity)
      for (const r of all) await p.writeRec(r.record)
    } catch (e) {
      p.fills.splice(0, p.fills.length, ...savedFills)
      restoreRecords()
      throw e
    }
    for (const id of rowIds) p.findPending(runId, id)!.status = 'confirmed'
    return ids
  }
}
