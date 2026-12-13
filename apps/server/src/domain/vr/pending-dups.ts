import type { ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { orderPriceKey } from './capture-identity'
import { markOf, matchVrFills, type VrExisting, type VrMark, type VrMarkKind } from './capture-match'
import type { VrFillRow, VrPendingRow, VrRepos } from './repo-types'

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

/** The booked fills left once each row has taken out at most one fill equal to it in side, shares, price and date (the order price is ignored: a typed fill usually has none). */
export function withoutShownRows(booked: readonly VrFillRow[], rows: readonly VrPendingRow[]): VrFillRow[] {
  const left = [...booked]
  for (const r of rows) {
    const i = left.findIndex((f) => f.side === r.side && f.shares === r.shares && f.price === r.price && f.filledOn === r.filledOn)
    if (i >= 0) left.splice(i, 1)
  }
  return left
}

function rawFill(r: VrPendingRow): RawFill {
  return {
    side: r.side, ticker: '', shares: r.shares, price: formatUsd(r.price), date: r.filledOn,
    ...(r.orderPrice === null ? {} : { orderPrice: formatUsd(r.orderPrice) }),
  }
}

/** The mark a waiting row shows: the matcher's `VrMark`, or a stored one whose kind, day, shares and order price are null when the row was stored before kinds were kept. */
export type VrShownMark = Omit<VrMark, 'kind' | 'on' | 'shares'> & { kind: VrMarkKind | null; on: ISODate | null; shares: number | null }

/** The mark a row stores (its `dup*` columns), or null for an unmarked row. */
export const storedMark = (r: Pick<VrPendingRow, 'dupPrice' | 'dupKind' | 'dupOn' | 'dupShares' | 'dupOrderPrice'>): VrShownMark | null =>
  r.dupPrice === null ? null : { price: r.dupPrice, kind: r.dupKind, on: r.dupOn, shares: r.dupShares, orderPrice: r.dupOrderPrice }

/** Confirm all leaves a row waiting when its mark cites another day or an impossible price (the row is most likely misread, and booking it would replace the real fills of the day). */
export const leavesWaiting = (m: VrShownMark | null): boolean => m?.kind === 'near-day' || m?.kind === 'impossible'

/** The columns that store a mark (all null for none). */
export const markColumns = (m: VrMark | null) =>
  ({ dupPrice: m?.price ?? null, dupKind: m?.kind ?? null, dupOn: m?.on ?? null, dupShares: m?.shares ?? null, dupOrderPrice: m?.orderPrice ?? null })

/**
 * The mark each waiting row shows now: its stored mark when it has one, else what the intake matcher says against the fills booked since.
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
      const left = withoutConfirmed(booked, confirmedOfSameCaptures.filter((c) => c.captureId === captureId).sort((a, b) => a.id - b.id))
      list = left.map((f): VrExisting => ({ kind: 'booked', side: f.side, shares: f.shares, price: f.price, filledOn: f.filledOn, orderPrice: f.orderPrice, source: f.source }))
      bookedFor.set(captureId, list)
    }
    return list
  }
  const marks = new Map<number, VrShownMark | null>()
  for (const r of rows) {
    if (r.dupPrice !== null) { marks.set(r.id, storedMark(r)); continue }
    const { rows: kept, drops } = matchVrFills(existingFor(r.captureId), [rawFill(r)], today)
    marks.set(r.id, drops.length > 0 ? markOf(drops[0]!.entry) : kept[0]?.mark ?? null)
  }
  return marks
}

/** Reads what vrShownMarks needs: nothing when every row carries a stored mark. */
export async function loadShownMarks(
  runId: number, rows: readonly VrPendingRow[], repos: Pick<VrRepos, 'vrFillRepo' | 'vrPendingRepo'>, today: ISODate,
): Promise<Map<number, VrShownMark | null>> {
  if (rows.every((r) => r.dupPrice !== null)) return vrShownMarks(rows, [], [], today)
  const captures = new Set(rows.map((r) => r.captureId))
  const [booked, confirmed] = await Promise.all([repos.vrFillRepo.listForRun(runId), repos.vrPendingRepo.listForRun(runId, 'confirmed')])
  return vrShownMarks(rows, booked, confirmed.filter((c) => captures.has(c.captureId)), today)
}
