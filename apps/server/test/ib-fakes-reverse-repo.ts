import type { IbCycleRow, IbReverseChangeRepo, IbReverseChangeRow, NewIbReverseChange } from '../src/domain/ib/repo-types'
import { FAKE_CREATED_AT } from './booking-fakes'

/** The change rows of the in-memory IB repositories and the one write the real `updateSettings` makes to them. */
export function makeIbReverseFake(cycles: IbCycleRow[]) {
  const changes: IbReverseChangeRow[] = []
  let last = 0 // like AUTO_INCREMENT: an id is never handed out again after a delete
  const byCycleDayId = (a: IbReverseChangeRow, b: IbReverseChangeRow) =>
    a.cycleId - b.cycleId || (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0) || a.id - b.id

  const ibReverseChangeRepo = {
    async listForRun(runId: number) { return changes.filter((c) => c.runId === runId).sort(byCycleDayId).map((c) => ({ ...c })) },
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

  /** What the real `ibCycleRepo.deleteById` does with a cycle's change rows. */
  function dropCycle(runId: number, cycleId: number): void {
    for (let i = changes.length - 1; i >= 0; i--) if (changes[i]!.cycleId === cycleId && changes[i]!.runId === runId) changes.splice(i, 1)
  }

  return { changes, ibReverseChangeRepo, checkChange, applyChange, dropCycle }
}
