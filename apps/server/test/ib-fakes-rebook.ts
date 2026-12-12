import type { IbCorrectionRow, IbCycleRow, IbFillRow, IbRebook, IbRebookResult, IbSettledDayRow, NewIbCycle, NewIbFill } from '../src/domain/ib/repo-types'
import type { makeIbSettleFake } from './ib-fakes-settle'

/**
 * `ibFillRepo.rebook` over the fake's own arrays, as `repos-ib-rebook.ts` writes it. All or nothing: the stores are put back when a step
 * throws (an id handed out stays used, as AUTO_INCREMENT does).
 */
export function makeIbRebook(store: {
  fills: IbFillRow[]; cycles: IbCycleRow[]; settled: IbSettledDayRow[]; corrections: IbCorrectionRow[]
  settle: ReturnType<typeof makeIbSettleFake>; addFill: (f: NewIbFill) => number; openCycle: (c: NewIbCycle) => number
}) {
  const copy = <R extends object>(rows: R[]): R[] => rows.map((x) => ({ ...x }))
  return async function rebook(runId: number, plan: IbRebook): Promise<IbRebookResult> {
    const foreign = [plan.insert, ...plan.moved].find((f) => f !== undefined && f.runId !== runId)
    if (foreign !== undefined) throw new Error(`ib rebook for run ${runId} was given a fill of run ${foreign.runId}`)
    if (plan.next.runId !== runId) throw new Error(`ib rebook for run ${runId} was given a cycle of run ${plan.next.runId}`)
    const { fills, cycles, settled, corrections, settle } = store
    const saved = {
      fills: copy(fills), cycles: copy(cycles), settled: copy(settled), corrections: copy(corrections), settles: copy(settle.settles), fillSettle: new Map(settle.fillSettle),
    }
    try {
      for (const id of plan.deleteIds) {
        const i = fills.findIndex((x) => x.id === id && x.runId === runId)
        if (i >= 0) fills.splice(i, 1)
      }
      if (plan.update !== undefined) {
        const { id, patch: p } = plan.update
        const f = fills.find((x) => x.id === id && x.runId === runId)
        if (f) Object.assign(f, { side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn, orderKind: p.orderKind, dayPart: p.dayPart ?? f.dayPart, source: f.source === 'assumed' ? 'manual' : f.source })
      }
      const id = plan.insert === undefined ? null : store.addFill(plan.insert)
      settle.writeSettle(runId, { cycleId: plan.closing.cycleId, how: 'close', endedCycle: true }, plan.closing.days.map((tradeDate) => ({ tradeDate, how: 'assumed' as const })), plan.closing.fills)
      const high = Math.max(0, ...fills.filter((f) => f.runId === runId).map((f) => f.id))
      store.openCycle({ ...plan.next, openFillId: Math.max(high, plan.next.openFillId) })
      return { id, movedIds: plan.moved.map((f) => store.addFill(f)) }
    } catch (e) {
      fills.splice(0, fills.length, ...saved.fills)
      cycles.splice(0, cycles.length, ...saved.cycles)
      settled.splice(0, settled.length, ...saved.settled)
      corrections.splice(0, corrections.length, ...saved.corrections)
      settle.settles.splice(0, settle.settles.length, ...saved.settles)
      settle.fillSettle.clear()
      for (const [k, v] of saved.fillSettle) settle.fillSettle.set(k, v)
      throw e
    }
  }
}
