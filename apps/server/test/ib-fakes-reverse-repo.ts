import type { IbCycleRow, IbReverseChangeRepo, IbReverseChangeRow, IbRunRow, NewIbReverseChange } from '../src/domain/ib/repo-types'
import { carryReverseChanges } from '../src/domain/ib/reverse-change'
import { FAKE_CREATED_AT } from './booking-fakes'

/** The change rows of the in-memory IB repositories and the one write the real `updateSettings` makes to them. */
export function makeIbReverseFake(cycles: IbCycleRow[], runs: IbRunRow[]) {
  const changes: IbReverseChangeRow[] = []
  let last = 0 // like AUTO_INCREMENT: an id is never handed out again after a delete
  const byCycleDayId = (a: IbReverseChangeRow, b: IbReverseChangeRow) =>
    a.cycleId - b.cycleId || (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0) || a.id - b.id

  const ibReverseChangeRepo = {
    async listForRun(runId: number) { return changes.filter((c) => c.runId === runId).sort(byCycleDayId).map((c) => ({ ...c })) },
    async takeBack(runId: number, cycleId: number, effectiveOn: string, runTenths: number | null) {
      const i = changes.findIndex((c) => c.runId === runId && c.cycleId === cycleId && c.effectiveOn === effectiveOn)
      if (i < 0) return false
      changes.splice(i, 1)
      const run = runs.find((r) => r.id === runId)
      if (run !== undefined) {
        if (runTenths === null) delete run.reverseAboveTenths
        else run.reverseAboveTenths = runTenths
      }
      return true
    },
  } satisfies IbReverseChangeRepo

  /** Throws for a change that is not a change of a cycle of run `runId`; the caller checks before it writes anything. */
  function checkChange(runId: number, change: NewIbReverseChange): void {
    if (change.runId !== runId) throw new Error(`ib reverse change for run ${change.runId} was given with the settings of run ${runId}`)
    if (!cycles.some((c) => c.id === change.cycleId && c.runId === runId)) throw new Error(`ib reverse change names cycle ${change.cycleId}, which is not a cycle of run ${runId}`)
  }

  /** The cycle loses its rows dated on or after the change's day, then gets the change. */
  function applyChange(change: NewIbReverseChange): void {
    for (let i = changes.length - 1; i >= 0; i--) {
      const c = changes[i]!
      if (c.cycleId === change.cycleId && c.effectiveOn >= change.effectiveOn) changes.splice(i, 1)
    }
    last = Math.max(last, ...changes.map((c) => c.id)) + 1
    changes.push({ ...change, id: last, createdAt: FAKE_CREATED_AT })
  }

  /** What the real `moveReverseChangesOnDelete` does; call it before the cycle is spliced out of `cycles`. */
  function moveOnDelete(runId: number, cycleId: number): void {
    const own = cycles.find((c) => c.id === cycleId && c.runId === runId)
    if (own === undefined) return
    const before = cycles.filter((c) => c.runId === runId && c.seq < own.seq).sort((a, b) => b.seq - a.seq)[0]
    const carried = carryReverseChanges(changes.filter((c) => c.runId === runId), cycleId, before?.id ?? null)
    for (let i = changes.length - 1; i >= 0; i--) if (changes[i]!.runId === runId) changes.splice(i, 1)
    changes.push(...carried)
  }

  return { changes, ibReverseChangeRepo, checkChange, applyChange, moveOnDelete }
}
