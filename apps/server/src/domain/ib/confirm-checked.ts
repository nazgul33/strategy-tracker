import { DomainError } from '@st/core'
import { withRunLock } from '../run-lock'
import {
  checkTicks, DayAsks, DayRefused, DayStale, pressDays, type DayCounts, type PressAccept, type PressBody, type PressGroup, type PressResult, type RefusedKey,
} from '../pending-press'
import { groupKey, type ViewGroup } from '../pending-view'
import { checkEarlyLoss, deleteIbFillLocked, waitingDaysOf, type WriteRead } from './booking'
import { ibAssumedDay } from './confirm-checked-assumed'
import { acceptOf, askOf, dayThen, namedRefusals, rankOf, type IbDayOp, type IbDayThen } from './confirm-checked-names'
import { guardWrite, horizonOf } from './cycle-end'
import { beginWrite, endWrite } from './entry'
import { placeOfFill } from './fill-place'
import { confirmBody, dropIbImageIfDone } from './pending'
import { listIbPendingPlaced, type IbPendingDeps } from './pending-list'
import { recordOf } from './pending-review'
import { ibViewGroups } from './pending-view'
import { canRebook } from './rebook'
import type { IbClosing, IbPendingRow, IbRunRow } from './repo-types'
import { IbClosedAfterError, IbCycleEndBlockedError, IbFillAfterEndError, IbRebookEndsNextError } from './write-errors'

const idOf = (key: string): number => Number(key.slice(1))

/** The `same` lines of a group: a waiting row and the booked fill it equals. */
const sameLines = (group: ViewGroup): { rowKey: string; fillKey: string }[] =>
  group.lines.flatMap((l) => (l.kind === 'same' && l.left !== null && l.right !== null ? [{ rowKey: l.left.key, fillKey: l.right.key }] : []))

/** What the day's own write and its checks need of the request: what the owner accepted on this day, and the days a press that stops here still has to run. */
interface Ctx { run: IbRunRow; read: WriteRead; day: string; ops: readonly IbDayOp[]; accepted: PressAccept | null; later: readonly string[]; deps: IbPendingDeps }

/**
 * The answer to an error of the day's checks. An unaccepted cycle end and an early sale that stops counting stop the press with their ask; an end
 * that cannot be booked refuses every op of the day; any other refusal names the op it failed on (`namedRefusals`). An error that is no refusal is raised again.
 */
function answered(e: unknown, c: Ctx): never {
  const ask = askOf(e, c.day, c.later)
  if (ask !== null) throw ask
  if (!(e instanceof DomainError)) throw e
  if (e instanceof IbCycleEndBlockedError) throw new DayRefused(c.ops.map((o): RefusedKey => ({ key: o.key, error: e.kind })), e.kind)
  const named = namedRefusals(c.run, c.read, c.ops, e.kind, c.deps)
  throw new DayRefused(named.map((r) => (e instanceof IbClosedAfterError && r.error === e.kind ? { ...r, closedOn: e.closedOn } : r)))
}

/**
 * A day whose whole write is one delete, refused `ib-fill-after-cycle-end`: with `rebookLater` accepted the fills dated on or after the end morning
 * move into the next cycle (`deleteIbFillLocked`, which also asks for the end and the early sale); without it, the press asks when the move is possible
 * (`canRebook`), and a day that cannot move them is refused as any other. In the accepted path a refusal that is no ask (`ib-rebook-ends-next-cycle`,
 * a fault of the next cycle's books) is the delete's own, with its own code.
 */
async function rebookDelete(c: Ctx, e: IbFillAfterEndError, built: IbDayThen, fillId: number): Promise<void> {
  if (c.accepted?.rebookLater === true) {
    try {
      await deleteIbFillLocked(c.read.run, c.read, fillId, c.deps, acceptOf(c.accepted))
    } catch (x) {
      if (x instanceof DomainError && askOf(x, c.day, c.later) === null && !(x instanceof IbCycleEndBlockedError)) {
        const key: RefusedKey = { key: c.ops[0]!.key, error: x.kind }
        throw new DayRefused([x instanceof IbRebookEndsNextError ? { ...key, endsOn: x.endsOn } : key], x.kind)
      }
      answered(x, c)
    }
    return
  }
  const { run, parts, target } = c.read
  const input = {
    run: c.run, read: { run, parts, target }, cycle: built.cycle, fills: built.then.fills, write: { kind: 'delete' as const, id: fillId }, day: c.day,
    horizon: horizonOf(target, [c.day]), saleDay: null, accept: {}, waitingDays: () => waitingDaysOf(c.run, c.deps), checkEarly: () => {},
  }
  if (await canRebook(input, e)) throw new DayAsks({ day: c.day, kind: 'rebook-later', endsOn: e.endsOn, later: [...c.later], moves: e.later })
  answered(e, c)
}

/**
 * One screenshot day of an IB run, under the caller's hold of the run lock and on its `beginWrite` read (D-IB1): the day's groups are built again
 * and the ticks checked; the ticked rows are booked (in `rankOf` order) and the ticked fills deleted, each read and checked as a typed fill's write
 * would be (`namedRefusals` names the line a refusal failed on); the cycle end (`guardWrite`) and the early sale that stops counting (`checkEarlyLoss`,
 * D-IB2) ask before anything is written; the `same` rows are cleared. All of it is one transaction (`ibPendingRepo.writeDay`) followed by `endWrite`.
 * An assumed day with no screenshot rows and no settle comes here too: its group has no row to book and no `same` line, so what it writes is its deletes
 * (a plain delete write, with the checks of a screenshot day), or nothing; the day stays assumed.
 * `later`: the body's days after `day`, carried by an ask. Answers the counts and the captures whose rows the day decided.
 */
export async function ibScreenshotDay(
  run: IbRunRow, read: WriteRead, day: string, group: PressGroup, accept: PressAccept | null, deps: IbPendingDeps, later: readonly string[],
): Promise<DayCounts & { captures: number[] }> {
  const rebuilt = await ibViewGroups(read.run, deps, read.parts, [day])
  checkTicks(rebuilt, [group])
  const view = rebuilt.find((g) => g.key === groupKey(group.day, group.side))!

  // A row put on this day from its screenshot has its own stored date: every row of the run is read, and a ticked one books on the group's day (D6).
  const [placed, stored] = await Promise.all([listIbPendingPlaced(read.run, deps, undefined, read.parts), deps.repos.ibPendingRepo.listForRun(run.id, 'pending')])
  const placedOf = new Map(placed.map((p) => [p.view.id, p])), storedOf = new Map(stored.map((r) => [r.id, r]))
  const keep = new Set(group.keep)

  const bookings = group.take.map((t) => {
    const p = placedOf.get(idOf(t.key)), row = storedOf.get(idOf(t.key))
    if (p === undefined || row === undefined) throw new DayStale()
    const v = p.view
    // The place belongs to the matched order: a saved kind of another order gets the typed rule's place.
    const place = placeOfFill({ orderKind: v.bookKind, takeProfitType: read.run.takeProfitType, afterClose: false, judged: v.bookKind === (v.order?.kind ?? null) ? p.judged : undefined })
    const op: IbDayOp = { kind: 'book', key: t.key, body: confirmBody({ ...v, filledOn: day }, v.bookKind ?? undefined), orderPrice: v.orderPrice, judged: place }
    return { op, row, rank: rankOf(v.side, place) }
  }).sort((a, b) => a.rank - b.rank || a.row.id - b.row.id)
  const deleteIds = group.delete.map(idOf).sort((a, b) => a - b)
  if (deleteIds.some((id) => !read.parts.fills.some((f) => f.id === id))) throw new DayStale()
  const ops: IbDayOp[] = [...deleteIds.map((fillId): IbDayOp => ({ kind: 'delete', key: `R${fillId}`, fillId })), ...bookings.map((b) => b.op)]
  const cleared = sameLines(view).map(({ rowKey, fillKey }) => {
    const row = storedOf.get(idOf(rowKey)), fill = read.parts.fills.find((f) => f.id === idOf(fillKey))
    if (row === undefined || fill === undefined) throw new DayStale()
    return { row, fill }
  })

  const c: Ctx = { run, read, day, ops, accepted: accept !== null && accept.day === day ? accept : null, later, deps }
  let closing: IbClosing | undefined
  let built: IbDayThen | undefined
  if (ops.length > 0) {
    try {
      built = dayThen(read.run, read, ops, deps)
      const guarded = await guardWrite(
        read.run, read.parts, built.then, built.cycle, day, read.target, horizonOf(read.target, [day]), built.saleDay, { acceptCycleEnd: c.accepted?.acceptCycleEnd },
        () => waitingDaysOf(read.run, deps),
      )
      checkEarlyLoss(read.parts, guarded.then, built.cycle, { acceptEarlyLoss: c.accepted?.acceptEarlyLoss === true })
      closing = guarded.closing
    } catch (e) {
      if (e instanceof IbFillAfterEndError && ops.length === 1 && ops[0]!.kind === 'delete' && cleared.length === 0) {
        await rebookDelete(c, e, built!, (ops[0] as Extract<IbDayOp, { kind: 'delete' }>).fillId)
        return { booked: 0, deleted: 1, cleared: 0, applied: 0, settled: 0, captures: [] }
      }
      answered(e, c)
    }
  }
  if (ops.length === 0 && cleared.length === 0) return { booked: 0, deleted: 0, cleared: 0, applied: 0, settled: 0, captures: [] }

  const reads = await deps.repos.captureReadRepo.forPending('ib', [...bookings.map((b) => b.row.id), ...cleared.map((x) => x.row.id)])
  const rows = built?.rows ?? []
  const write = {
    deleteIds,
    confirm: bookings.map((b, n) => ({ id: b.row.id, fill: rows[n]!, record: recordOf(reads.get(b.row.id), b.row, 'confirmed', rows[n]!, keep.has(b.op.key)) })),
    clear: cleared.map(({ row, fill }) => ({
      id: row.id,
      record: recordOf(reads.get(row.id), row, 'confirmed', { side: row.side, shares: row.shares, price: row.price, fee: row.fee ?? fill.fee, filledOn: day }, false),
    })),
  }
  if ((await deps.repos.ibPendingRepo.writeDay(run.id, write, closing)) === null) throw new DayStale()
  await endWrite(read.run, deps, read.target)
  const decided: IbPendingRow[] = [...bookings.map((b) => b.row), ...cleared.map((x) => x.row)]
  return {
    booked: write.confirm.length, deleted: write.deleteIds.length, cleared: write.clear.length, applied: 0, settled: 0,
    captures: [...new Set(decided.map((r) => r.captureId))],
  }
}

/**
 * The IB press (D22, D-IB6): each day of the body is one hold of the run lock, one `beginWrite` read and one transaction; a refused, stale or asking day
 * stops the run's later days (`not-run`). A group with a `settle` is an assumed day to settle (`ibAssumedDay`, oldest first); any other is a day written
 * from its ticks (`ibScreenshotDay`). The images of the captures the day decided are dropped after the lock; a failure there is logged and never refuses the written day.
 */
export function confirmCheckedIb(run: IbRunRow, body: PressBody, deps: IbPendingDeps): Promise<PressResult> {
  const days = [...new Set(body.groups.map((g) => g.day))].sort()
  const settledInPress = new Set<string>()
  return pressDays(body, async (day, groups) => {
    const { captures, ...counts } = await withRunLock(run.id, async () => {
      const read = await beginWrite(run, deps)
      const group = groups[0]!, later = days.filter((d) => d > day)
      if (group.settle !== null) return { ...(await ibAssumedDay(run, read, day, group, body.accept, deps, { settledInPress, later })), captures: [] }
      return ibScreenshotDay(run, read, day, group, body.accept, deps, later)
    })
    for (const captureId of captures) {
      try {
        await dropIbImageIfDone(captureId, deps)
      } catch (e) {
        console.error('capture image drop failed after a press day:', day, captureId, String(e))
      }
    }
    return counts
  }, { stopAfterFailure: true })
}
