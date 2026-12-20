import { loadIbParts, type IbParts } from '../src/domain/ib/load'
import { orderDay } from '../src/domain/ib/order-day'
import type { IbPendingDeps, IbPendingView } from '../src/domain/ib/pending-list'
import { ibPendingView } from '../src/domain/ib/pending-view'
import type { IbRunRow } from '../src/domain/ib/repo-types'
import type { ViewGroup, ViewSide, ViewTag } from '../src/domain/pending-view'

type ShownOrder = Omit<NonNullable<IbPendingView['order']>, 'price' | 'fillPrice'> & { price: bigint | string | null; fillPrice: bigint | string | null }

/** A waiting row as the IB view shows its left side. `price`, `orderPrice`, `dupPrice` and the prices inside `order` are bigints in-process and the wire's decimal strings when a script passes wire groups. */
export interface ShownRow {
  id: number; day: string /* the group's day */; side: 'buy' | 'sell'; shares: number; price: bigint | string; fee: number | null
  filledOn: string /* stored */; orderPrice: bigint | string | null; captureId: number | null; hasImage: boolean; imageKept: boolean; edited: boolean
  dateRead: boolean /* no `undated` tag */; label: string | null; planShares: number | null /* `ib-label` */; bookKind: string | null /* `books-as` */
  orderKind: string | null /* `saved-kind` */; order: ShownOrder | null /* `ib-order` without `t` */; dupPrice: bigint | string | null /* `mark`'s price */
  grownFrom: number | null /* `grown` */; disabled: ViewSide['disabled']; handOnly: ViewSide['handOnly']
}

const tagOf = <T extends ViewTag['t']>(side: ViewSide, name: T): Extract<ViewTag, { t: T }> | undefined =>
  side.tags.find((tag): tag is Extract<ViewTag, { t: T }> => tag.t === name)

function decode(day: string, side: ViewSide): ShownRow {
  if (side.price === null) throw new Error(`the left side ${side.key} has no price`)
  const tag = tagOf(side, 'ib-order')
  const label = tagOf(side, 'ib-label')
  let order: ShownRow['order'] = null
  if (tag !== undefined) {
    const { t: _t, ...matched } = tag
    order = matched
  }
  return {
    id: Number(side.key.slice(1)), day, side: side.side, shares: side.shares, price: side.price, fee: side.fee, filledOn: side.filledOn, orderPrice: side.orderPrice,
    captureId: side.captureId, hasImage: side.hasImage, imageKept: side.imageKept, edited: side.edited, dateRead: tagOf(side, 'undated') === undefined,
    label: label?.label ?? null, planShares: label?.planShares ?? null, bookKind: tagOf(side, 'books-as')?.kind ?? null,
    orderKind: tagOf(side, 'saved-kind')?.kind ?? null, order,
    dupPrice: tagOf(side, 'mark')?.price ?? null, grownFrom: tagOf(side, 'grown')?.from ?? null, disabled: side.disabled, handOnly: side.handOnly,
  }
}

/** Every left side whose key starts with `L`, decoded, sorted by stored date, then id. A script passes wire groups (prices as strings). */
export function shownRows(groups: readonly ViewGroup[]): ShownRow[] {
  const rows = groups.flatMap((g) => g.lines.flatMap((l) => (l.left !== null && l.left.key.startsWith('L') ? [decode(g.day, l.left)] : [])))
  return rows.sort((a, b) => (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : a.id - b.id))
}

/** `ibPendingView` over the parts loaded for the order day (`loadIbParts(run, deps.repos, orderDay(deps.now))`, which opens no cycle) unless given. */
export async function viewRows(t: { run: IbRunRow; deps: IbPendingDeps }, parts?: IbParts): Promise<ShownRow[]> {
  const read = parts ?? await loadIbParts(t.run, t.deps.repos, orderDay(t.deps.now))
  return shownRows((await ibPendingView(t.run, t.deps, read)).groups)
}
