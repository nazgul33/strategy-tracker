import { DomainError } from '@st/core'
import type { VrSplit } from '@st/strategies/value-rebalancing'
import { withRunLock } from '../run-lock'
import { checkTicks, DayRefused, DayStale, namedByPrefix, pressDays, type DayCounts, type PressBody, type PressGroup, type PressResult, type RefusedKey } from '../pending-press'
import { groupKey, type ViewGroup } from '../pending-view'
import type { DecisionRecord } from '../vision-records-types'
import { checkFillDate, checkVrFillTotals, vrFillSetSplits } from './booking'
import { entryIdentity, vrEntryOf } from './capture-identity'
import { requireOpenVrRunNow } from './closed'
import { vrViewGroups, type VrViewDeps } from './pending-view'
import { vrRecordOf } from './pending-review'
import { dropVrImageIfDone, rowPatch } from './pending-support'
import { VrPendingChangedError, type NewVrFill, type VrDayWrite, type VrFillRow, type VrPendingRow, type VrRunRow } from './repo-types'

type Patch = Omit<NewVrFill, 'runId'>
type DeleteOp = { kind: 'delete'; key: string; fill: VrFillRow }
type BookOp = { kind: 'book'; key: string; row: VrPendingRow; day: string; keep: boolean; patch: Patch | null }
type Op = DeleteOp | BookOp

const idOf = (key: string): number => Number(key.slice(1))
const sideRank = (side: 'buy' | 'sell'): number => (side === 'sell' ? 1 : 0)

/** The ticked keys of a day in the order the press names them: each group's takes, then its deletes. */
const tickedOf = (groups: readonly PressGroup[]): string[] => groups.flatMap((g) => [...g.take.map((t) => t.key), ...g.delete])

/** A refusal that every ticked key of the day carries as its own code. */
const refuseAll = (groups: readonly PressGroup[], code: string): DayRefused => new DayRefused(tickedOf(groups).map((key): RefusedKey => ({ key, error: code })), code)

/** The `same` lines of the groups: a waiting row and the booked fill it equals. */
function sameLines(groups: readonly ViewGroup[]): { rowKey: string; fillKey: string }[] {
  return groups.flatMap((g) => g.lines.flatMap((l) => (l.kind === 'same' && l.left !== null && l.right !== null ? [{ rowKey: l.left.key, fillKey: l.right.key }] : [])))
}

/**
 * One press day of a VR run, under the run's lock: the ticked rows are booked, the ticked fills deleted, and the `same` rows cleared in one write.
 * Answers the counts and the captures whose rows the day decided.
 */
async function pressDay(run: VrRunRow, day: string, groups: PressGroup[], deps: VrViewDeps): Promise<{ counts: DayCounts; captureIds: number[] }> {
  let fresh: VrRunRow
  try {
    fresh = await requireOpenVrRunNow(deps.repos.vrRunRepo, run.id)
  } catch (e) {
    if (e instanceof DomainError && e.kind === 'run-closed') throw refuseAll(groups, 'run-closed')
    throw e
  }
  const rebuilt = await vrViewGroups(fresh, deps, [day])
  checkTicks(rebuilt, groups)
  const sent = new Set(groups.map((g) => groupKey(g.day, g.side)))
  const [rows, fills, cash] = await Promise.all([
    deps.repos.vrPendingRepo.listForRun(fresh.id, 'pending'), deps.repos.vrFillRepo.listForRun(fresh.id), deps.repos.vrCashRepo.listForRun(fresh.id),
  ])
  const rowOf = new Map(rows.map((r) => [r.id, r]))
  const fillOf = new Map(fills.map((f) => [f.id, f]))
  const keep = new Set(groups.flatMap((g) => g.keep))

  const bookings = groups.flatMap((g) => g.take.map((t): BookOp => {
    const row = rowOf.get(idOf(t.key))
    if (row === undefined) throw new DayStale()
    return { kind: 'book', key: t.key, row, day: g.day, keep: keep.has(t.key), patch: null }
  })).sort((a, b) => sideRank(a.row.side) - sideRank(b.row.side) || a.row.id - b.row.id)
  const deletes = groups.flatMap((g) => g.delete).map((key): DeleteOp => {
    const fill = fillOf.get(idOf(key))
    if (fill === undefined) throw new DayStale()
    return { kind: 'delete', key, fill }
  }).sort((a, b) => idOf(a.key) - idOf(b.key))
  const ops: Op[] = [...deletes, ...bookings]

  const parse = (op: Op): void => {
    if (op.kind === 'delete') return
    op.patch = rowPatch({ ...op.row, filledOn: op.day }, fresh.costPpm)
    checkFillDate(op.patch, deps)
  }
  try {
    ops.forEach(parse)
  } catch (e) {
    if (!(e instanceof DomainError)) throw e
    throw new DayRefused(namedByPrefix(ops, (op) => op.key, parse, () => {}, e.kind))
  }

  if (ops.length > 0) {
    let splits: VrSplit[]
    try {
      splits = await vrFillSetSplits(fresh, [day], deps, { held: bookings.length > 0 })
    } catch (e) {
      if (e instanceof DomainError) throw refuseAll(groups, e.kind)
      throw e
    }
    const check = (prefix: readonly Op[]): void => {
      const gone = new Set(prefix.flatMap((op) => (op.kind === 'delete' ? [op.fill.id] : [])))
      const added = prefix.flatMap((op) => (op.kind === 'book' ? [op.patch!] : []))
      checkVrFillTotals([...fills.filter((f) => !gone.has(f.id)), ...added], cash, splits)
    }
    try {
      check(ops)
    } catch (e) {
      if (!(e instanceof DomainError)) throw e
      throw new DayRefused(namedByPrefix(ops, (op) => op.key, null, check, e.kind))
    }
  }

  const cleared = sameLines(rebuilt.filter((g) => sent.has(g.key))).map(({ rowKey, fillKey }) => {
    const row = rowOf.get(idOf(rowKey)), fill = fillOf.get(idOf(fillKey))
    if (row === undefined || fill === undefined) throw new DayStale()
    return { row, fill }
  })
  const reads = await deps.repos.captureReadRepo.forPending('vr', [...bookings.map((b) => b.row.id), ...cleared.map((c) => c.row.id)])
  const write: VrDayWrite = {
    runId: fresh.id,
    confirm: bookings.map((b) => ({ rowId: b.row.id, fill: { runId: fresh.id, ...b.patch! }, record: vrRecordOf(reads.get(b.row.id), b.row, 'confirmed', b.patch!, b.keep) })),
    deleteFillIds: deletes.map((d) => d.fill.id),
    clear: cleared.map(({ row, fill }): { rowId: number; record: DecisionRecord } => ({
      rowId: row.id,
      record: vrRecordOf(reads.get(row.id), row, 'confirmed', { side: row.side, shares: row.shares, price: row.price, fee: row.fee ?? fill.fee, filledOn: day }, false),
    })),
    stamp: cleared.flatMap(({ row, fill }) => (
      entryIdentity(vrEntryOf('booked')(fill)) === null && entryIdentity(vrEntryOf('waiting')({ ...row, filledOn: day })) !== null
        ? [{ fillId: fill.id, orderPrice: row.orderPrice, orderType: row.orderType, orderedShares: row.orderedShares, orderTime: row.orderTime }] : []
    )),
  }
  if (write.confirm.length + write.deleteFillIds.length + write.clear.length > 0) {
    try {
      await deps.repos.vrPendingRepo.writeDay(write)
    } catch (e) {
      if (e instanceof VrPendingChangedError) throw new DayStale()
      throw e
    }
  }
  return {
    counts: { booked: write.confirm.length, deleted: write.deleteFillIds.length, cleared: write.clear.length, applied: 0, settled: 0 },
    captureIds: [...new Set([...bookings.map((b) => b.row.captureId), ...cleared.map((c) => c.row.captureId)])],
  }
}

/**
 * The VR press (D22, D-VR1): each day of the body is one hold of the run lock and one transaction; a refused or stale day writes nothing and the next
 * day goes on. The images of the captures the day decided are dropped after the lock; a failure there is logged and never refuses the written day.
 */
export function confirmCheckedVr(run: VrRunRow, body: PressBody, deps: VrViewDeps): Promise<PressResult> {
  return pressDays(body, async (day, groups) => {
    const { counts, captureIds } = await withRunLock(run.id, () => pressDay(run, day, groups, deps))
    for (const captureId of captureIds) {
      try {
        await dropVrImageIfDone(captureId, deps)
      } catch (e) {
        console.error('capture image drop failed after a press day:', day, captureId, String(e))
      }
    }
    return counts
  }, { stopAfterFailure: false })
}
