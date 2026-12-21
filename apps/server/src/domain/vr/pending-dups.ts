import type { ISODate } from '@st/core'
import { matchVrCapture, orderPriceKey, storedFill, vrEntryOf } from './capture-identity'
import { markOf, type VrExisting, type VrMark, type VrMarkKind } from './capture-match'
import type { VrFillRow, VrPendingRow, VrRepos } from './repo-types'
import { captureIdsOf } from '../capture-ids'
import { isBrokerRow } from '../pending-evidence'

type Valued = Pick<VrFillRow, 'side' | 'shares' | 'price' | 'filledOn' | 'orderPrice'>

const sameValue = (a: Valued, b: Valued) =>
  a.side === b.side && a.shares === b.shares && a.price === b.price && a.filledOn === b.filledOn && (a.orderPrice ?? null) === (b.orderPrice ?? null)

type Ordered = Pick<VrFillRow, 'side' | 'orderType' | 'orderedShares' | 'orderPrice' | 'orderTime' | 'filledOn'> & { dateRead?: boolean }

// The order a fill or row belongs to: a fill booked from a row keeps it, and a fill edit never changes the order type, ordered shares or order time.
// The trade date is part of it (a row's date read, a fill's date): a row whose date was not read has none, and a fill whose date was edited is no longer found.
// A market order has no order price: it stands as `none`, as in the intake identity.
const orderOf = (x: Ordered): string | null =>
  !x.orderType || x.orderedShares === null || !x.orderTime || x.dateRead === false
    ? null
    : JSON.stringify([x.side, x.filledOn, x.orderType, x.orderedShares, orderPriceKey(x.orderPrice), x.orderTime])

/**
 * The booked fills left once each confirmed row has taken out at most one fill. An identified row first takes a fill of its order (side, trade
 * date, order type, ordered shares, order price, order time), whatever its price or shares now (the owner may have edited them): the one equal to
 * it in value, else one with its shares, else the first. Every row left (unidentified, or its order's fill gone) then takes a fill equal to it in value.
 */
export function withoutConfirmed(booked: readonly VrFillRow[], confirmed: readonly VrPendingRow[]): VrFillRow[] {
  const left = [...booked]
  const own = (f: VrFillRow, c: VrPendingRow) => { const o = orderOf(c); return o !== null && orderOf(f) === o }
  const passes: ((f: VrFillRow, c: VrPendingRow) => boolean)[] = [
    (f, c) => own(f, c) && sameValue(f, c), (f, c) => own(f, c) && f.shares === c.shares, own, sameValue,
  ]
  // Pass by pass over every row, so a looser pass of one row never takes the fill a stricter pass gives another.
  let rows = [...confirmed]
  for (const pass of passes) {
    rows = rows.filter((c) => {
      const i = left.findIndex((f) => pass(f, c))
      if (i >= 0) left.splice(i, 1)
      return i < 0
    })
  }
  return left
}

/** The mark a waiting row shows: the matcher's `VrMark`, or a stored one whose kind, day, shares and order price are null when the row was stored before kinds were kept. */
export type VrShownMark = Omit<VrMark, 'kind' | 'on' | 'shares'> & { kind: VrMarkKind | null; on: ISODate | null; shares: number | null }

/** The mark a row stores (its `dup*` columns), or null for an unmarked row. */
export const storedMark = (r: Pick<VrPendingRow, 'dupPrice' | 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice'>): VrShownMark | null =>
  r.dupPrice === null ? null : { price: r.dupPrice, kind: r.dupKind, on: r.dupOn, shares: r.dupShares, orderPrice: r.dupOrderPrice }

/** The columns that store a mark (all null for none). */
export const markColumns = (m: VrMark | null) =>
  ({ dupPrice: m?.price ?? null, dupKind: m?.kind ?? null, dupOn: m?.on ?? null, dupShares: m?.shares ?? null, dupOrderPrice: m?.orderPrice ?? null })

/**
 * The mark each waiting row shows now: its stored mark when it has one, else what the intake matcher says against the fills booked since, with
 * each fill's full order identity (as at intake: no mark between two different known orders, an identity found again is dropped or updates).
 * A fill that a confirmed row of the row's own capture booked is not a duplicate of that capture's other rows, so it is left out (each confirmed
 * row leaves out one fill equal to it). A row the matcher would drop shows its own price, citing the booked fill it equals.
 */
export function vrShownMarks(
  rows: readonly VrPendingRow[], booked: readonly VrFillRow[], confirmedOfSameCaptures: readonly VrPendingRow[], today: ISODate,
): Map<number, VrShownMark | null> {
  const bookedFor = new Map<number, VrExisting[]>()
  const existingFor = (captureId: number): VrExisting[] => {
    let list = bookedFor.get(captureId)
    if (list === undefined) {
      list = withoutConfirmed(booked, confirmedOfSameCaptures.filter((c) => c.captureId === captureId).sort((a, b) => a.id - b.id)).map(vrEntryOf('booked'))
      bookedFor.set(captureId, list)
    }
    return list
  }
  const marks = new Map<number, VrShownMark | null>()
  for (const r of rows) {
    if (isBrokerRow(r) || r.captureId === null) { marks.set(r.id, null); continue }
    if (r.dupPrice !== null) { marks.set(r.id, storedMark(r)); continue }
    const { rows: kept, drops } = matchVrCapture(existingFor(r.captureId), [storedFill(r)], today)
    marks.set(r.id, drops.length > 0 ? markOf(drops[0]!.entry) : kept[0]?.mark ?? null)
  }
  return marks
}

/** Reads what vrShownMarks needs: nothing when every row carries a stored mark or is a broker row (which shows none). */
export async function loadShownMarks(
  runId: number, rows: readonly VrPendingRow[], repos: Pick<VrRepos, 'vrFillRepo' | 'vrPendingRepo'>, today: ISODate,
): Promise<Map<number, VrShownMark | null>> {
  if (rows.every((r) => r.dupPrice !== null || isBrokerRow(r))) return vrShownMarks(rows, [], [], today)
  const captures = new Set(captureIdsOf(rows))
  const [booked, confirmed] = await Promise.all([repos.vrFillRepo.listForRun(runId), repos.vrPendingRepo.listForRun(runId, 'confirmed')])
  return vrShownMarks(rows, booked, confirmed.filter((c) => c.captureId !== null && captures.has(c.captureId)), today)
}
