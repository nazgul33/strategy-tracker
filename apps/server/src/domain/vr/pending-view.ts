import { groupKey, groupVersion, isTypedFill, linesOf, shotOrdinals, undatedDayOf, type MarkTag, type ViewAnswer, type ViewGroup, type ViewItem, type ViewSide, type ViewTag } from '../pending-view'
import { entryIdentity, vrEntryOf } from './capture-identity'
import { pendingViews, type VrPendingDeps, type VrPendingView } from './pending-support'
import type { VrFillRow, VrPendingRow, VrRepos, VrRunRow } from './repo-types'
import { captureIdsOf } from '../capture-ids'

export interface VrViewDeps extends VrPendingDeps { repos: VrPendingDeps['repos'] & Pick<VrRepos, 'vrCycleRepo'> }

type Side = 'buy' | 'sell'

/** `placed`: an undated row put on the one day its screenshot's dated rows carry; false for a row that stayed on its stored day. */
interface Placed { view: VrPendingView; row: VrPendingRow; day: string; side: Side; placed: boolean }

const leftItem = (p: Placed, ordinal: number | null, run: VrRunRow, today: string): ViewItem => {
  const v = p.view, row = p.row
  const tags: ViewTag[] = []
  if (v.dupOf !== null) tags.push({ t: 'mark', price: v.dupOf.price, kind: v.dupOf.kind, on: v.dupOf.on, shares: v.dupOf.shares, ...(v.dupOf.orderPrice === null ? {} : { orderPrice: v.dupOf.orderPrice }) })
  if (v.edited) tags.push({ t: 'edited' })
  if (!v.dateRead) tags.push({ t: 'undated', day: p.day, shot: ordinal ?? 0, placed: p.placed })
  return {
    view: {
      key: `L${v.id}`, side: v.side, filledOn: v.filledOn, orderPrice: v.orderPrice, orderType: row.orderType, shares: v.shares, orderedShares: row.orderedShares,
      price: v.price, fee: v.fee, shot: ordinal, badge: null, source: 'screenshot', bucket: null, captureId: v.captureId, hasImage: v.hasImage,
      imageKept: v.imageKept, edited: v.edited, tags, handOnly: v.dateRead ? null : 'undated', notAlone: null,
      disabled: run.status === 'closed' ? 'run-closed' : v.filledOn > today ? 'after-today' : null,
    },
    orderKey: v.dateRead ? entryIdentity(vrEntryOf('waiting')(row)) : null,
    link: v.updatesFill === null ? null : `R${v.updatesFill.id}`,
  }
}

/**
 * A fill is shown as booked from a screenshot when its source is one, or when it carries an order identity although it was typed: a cleared
 * `same` row stamped it (D23), so a screenshot showed it (decision 16). A typed fill with no identity stays typed.
 */
const rightItem = (f: VrFillRow, run: VrRunRow): ViewItem => {
  const orderKey = entryIdentity(vrEntryOf('booked')(f))
  return {
    view: {
      key: `R${f.id}`, side: f.side, filledOn: f.filledOn, orderPrice: f.orderPrice, orderType: f.orderType, shares: f.shares, orderedShares: f.orderedShares,
      price: f.price, fee: f.fee, shot: null, badge: null, source: f.source === 'manual' && orderKey === null ? 'typed' : 'screenshot', bucket: null, captureId: null,
      hasImage: false, imageKept: false, edited: false, tags: [], handOnly: null, disabled: run.status === 'closed' ? 'run-closed' : null, notAlone: null,
    },
    orderKey,
    link: null,
  }
}

/**
 * Decision 14: a mark is explained when it cites a booked entry of the group's day and the group's right side holds that fill as a typed fill (no
 * order price; a re-read of a screenshot-booked fill with a misread order price is not explained): its price and shares
 * are the mark's, and the shares are the row's own (a partly booked order, whose cited fill has other shares than the row, is not explained).
 * A near-day, impossible, twin or legacy (no kind) mark, a mark against a waiting or rejected entry, and a mark whose fill is gone stay hand only.
 */
function explainsVrMark(mark: MarkTag, fills: readonly ViewSide[], row: ViewSide, day: string): boolean {
  return mark.kind === 'booked' && mark.on === day && fills.some((f) => isTypedFill(f) && f.price === mark.price && f.shares === mark.shares && f.shares === row.shares)
}

/** The groups of the run's waiting rows, oldest day first, buys before sells; `days` keeps only those days (the press rebuilds one day). */
export async function vrViewGroups(run: VrRunRow, deps: VrViewDeps, days?: readonly string[]): Promise<ViewGroup[]> {
  const [rows, fills, cycle] = await Promise.all([
    deps.repos.vrPendingRepo.listForRun(run.id, 'pending'), deps.repos.vrFillRepo.listForRun(run.id), deps.repos.vrCycleRepo.latest(run.id),
  ])
  const views = await pendingViews(run.id, rows, deps)
  const undated = undatedDayOf(views.flatMap((v) => (v.captureId === null ? [] : [{ captureId: v.captureId, dated: v.dateRead, day: v.filledOn }])))
  const placed = new Map<string, Placed[]>()
  const rowOf = new Map(rows.map((r) => [r.id, r]))
  for (const view of views) {
    const shotDay = view.dateRead || view.captureId === null ? null : undated(view.captureId)
    const day = view.dateRead ? view.filledOn : shotDay ?? view.filledOn
    if (days !== undefined && !days.includes(day)) continue
    const key = groupKey(day, view.side)
    placed.set(key, [...(placed.get(key) ?? []), { view, row: rowOf.get(view.id)!, day, side: view.side, placed: shotDay !== null }])
  }
  const keys = [...placed.keys()].sort((a, b) => {
    const [da, sa] = a.split(':'), [db, sb] = b.split(':')
    return da! === db! ? (sa === sb ? 0 : sa === 'buy' ? -1 : 1) : da! < db! ? -1 : 1
  })
  const groups: ViewGroup[] = []
  for (const key of keys) {
    const mine = placed.get(key)!
    const { day, side } = mine[0]!
    const ordinals = shotOrdinals(captureIdsOf(mine.map((p) => p.view)))
    const left = mine.map((p) => leftItem(p, p.view.captureId === null ? null : ordinals.get(p.view.captureId)!, run, deps.today))
    const right = fills.filter((f) => f.filledOn === day && f.side === side).map((f) => rightItem(f, run))
    const { lines, why } = linesOf(side, left, right, undefined, (mark, fills, row) => explainsVrMark(mark, fills, row, day))
    const shots = [...ordinals].map(([captureId, ordinal]) => ({ ordinal, captureId, rows: mine.filter((p) => p.view.captureId === captureId).length }))
    const body: Omit<ViewGroup, 'version'> = {
      key, runId: run.id, day, side, shots, lines, why, beforeCycle: cycle !== null && day < cycle.startDate, assumed: null, replaced: [], unmatched: [],
    }
    groups.push({ ...body, version: await groupVersion(body, 'vr') })
  }
  return groups
}

export async function vrPendingView(run: VrRunRow, deps: VrViewDeps): Promise<ViewAnswer> {
  return { today: deps.today, groups: await vrViewGroups(run, deps) }
}
