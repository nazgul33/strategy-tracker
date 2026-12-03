import type { IbCycleRow, IbReverseChangeRepo, IbReverseChangeRow, IbReverseRewrite, IbRunRow } from '../src/domain/ib/repo-types'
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
    async takeBack(runId: number, cycleId: number, effectiveOn: string, runTenths: number | null, runOnPrice: boolean) {
      const i = changes.findIndex((c) => c.runId === runId && c.cycleId === cycleId && c.effectiveOn === effectiveOn)
      if (i < 0) return false
      changes.splice(i, 1)
      const run = runs.find((r) => r.id === runId)
      if (run !== undefined) {
        if (runTenths === null) delete run.reverseAboveTenths
        else run.reverseAboveTenths = runTenths
        if (runOnPrice) run.reverseOnPrice = true
        else delete run.reverseOnPrice
      }
      return true
    },
  } satisfies IbReverseChangeRepo

  /** What `rewriteReverseChanges` does, so the caller's other writes stay unmade when it throws: call `checkRewrite` first. */
  function checkRewrite(runId: number, rewrite: IbReverseRewrite): void {
    if (rewrite.runId !== runId) throw new Error(`ib reverse rewrite for run ${rewrite.runId} was given with the settings of run ${runId}`)
    if (!cycles.some((c) => c.id === rewrite.cycleId && c.runId === runId)) throw new Error(`ib reverse rewrite names cycle ${rewrite.cycleId}, which is not a cycle of run ${runId}`)
    for (const r of rewrite.rows) {
      if (r.runId !== runId || r.cycleId !== rewrite.cycleId) throw new Error('ib reverse rewrite has a row of another run or cycle')
      if (r.effectiveOn < rewrite.from) throw new Error(`ib reverse rewrite has a row dated ${r.effectiveOn}, before ${rewrite.from}`)
    }
  }

  /** The cycle loses its rows dated on or after `from`, then gets the given rows. */
  function applyRewrite(rewrite: IbReverseRewrite): void {
    for (let i = changes.length - 1; i >= 0; i--) {
      const c = changes[i]!
      if (c.cycleId === rewrite.cycleId && c.effectiveOn >= rewrite.from) changes.splice(i, 1)
    }
    for (const row of rewrite.rows) {
      last = Math.max(last, ...changes.map((c) => c.id)) + 1
      changes.push({ ...row, id: last, createdAt: FAKE_CREATED_AT })
    }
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

  return { changes, ibReverseChangeRepo, checkRewrite, applyRewrite, moveOnDelete }
}
