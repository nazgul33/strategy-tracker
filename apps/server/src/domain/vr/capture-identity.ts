import type { ISODate } from '@st/core'
import { formatUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { KIND_ORDER, isMarketOrderPrice, knownOrderPrice, markOf, matchVrFillsUsing, type VrExisting, type VrMark } from './capture-match'
import type { VrPendingRow } from './repo-types'

// A screenshot fill's identity on its day is (date, order type, ordered shares, order price or `none`, order time); the ticker is the run's.
// A market order's price (a read 0, or a stored null) is `none`. A fill with one of the others unread, or an order price that was not read at
// all, is not identified and takes the heuristic passes of capture-match.ts.
// An identified fill is first compared with the identified entries (booked fills, waiting and rejected rows): the same identity with the
// same executed shares and price is the same row (dropped); fewer executed shares than the identity's largest entry is an older view of the
// order (dropped against that entry); more shares, or the same shares at another price, is the same order read later, kept as a row that
// updates the entry. A fill of another identity than an identified entry is never dropped against it (it may be marked). Rows of one screenshot
// with one identity, executed shares and price are one fill read twice: one is kept, the copies are dropped (counted, not shown). Two
// incoming fills of one identity that differ in shares or price are twins: they skip the identity pass.

export interface VrCaptureMatch {
  /** In screenshot order; `updates` is the entry a kept row updates, else null; `mark` is what `dupPrice` cites. */
  rows: { fill: RawFill; dupPrice: bigint | null; mark: VrMark | null; updates: VrExisting | null }[]
  /** The fills dropped, each with the entry it matched, by identity (`identity`) or by the heuristic passes (`match`). */
  drops: { fill: RawFill; entry: VrExisting; by: 'identity' | 'match' }[]
  /** The fills dropped as copies of another row of the same screenshot (same identity, executed shares and price); they name no entry. */
  copies: RawFill[]
}

export const NO_ORDER_PRICE = 'none'

/** The order price part of an identity: the price, or `none` for a market order (a stored null). */
export const orderPriceKey = (op: bigint | null): string => (op === null || op <= 0n ? NO_ORDER_PRICE : op.toString())

const stem = (side: string, date: string | null | undefined, type: string | null | undefined, shares: number | null | undefined, time: string | null | undefined): unknown[] | null =>
  date == null || !type || shares == null || !time ? null : [side, date, type, shares, time]
const identity = (s: unknown[] | null, price: string | null): string | null => (s === null || price === null ? null : JSON.stringify([s[0], s[1], s[2], s[3], price, s[4]]))

// A fill's order price part: a known price, `none` for a read 0 (a market order), null for one not read at all.
const fillPrice = (f: RawFill): string | null => {
  const op = knownOrderPrice(f.orderPrice)
  return op !== null ? op.toString() : isMarketOrderPrice(f.orderPrice) ? NO_ORDER_PRICE : null
}
const fillStem = (f: RawFill) => stem(f.side, f.date, f.orderType, f.orderedShares, f.orderTime)
const entryStem = (e: VrExisting) => stem(e.side, e.filledOn, e.orderType, e.orderedShares, e.orderTime)

/** An entry of the matcher from a stored fill (`booked`, with its origin) or row (`waiting`, `rejected`). */
export const vrEntryOf = (kind: VrExisting['kind']) => (r: Omit<VrExisting, 'kind'> & { id: number }): VrExisting => ({
  kind, id: r.id, side: r.side, shares: r.shares, price: r.price, filledOn: r.filledOn, orderPrice: r.orderPrice,
  orderType: r.orderType, orderedShares: r.orderedShares, orderTime: r.orderTime,
  ...(kind === 'booked' ? { source: r.source } : {}),
})

export const fillIdentity = (f: RawFill): string | null => identity(fillStem(f), fillPrice(f))
export const entryIdentity = (e: VrExisting): string | null => identity(entryStem(e), orderPriceKey(knownOrderPrice(e.orderPrice)))

// The same order as an entry (side, day, order type, ordered shares, order time) but another order price: the one order read with a misread price.
const nearIdentity = (f: RawFill, e: VrExisting): boolean => {
  const a = fillStem(f), b = entryStem(e), p = fillPrice(f)
  return a !== null && b !== null && p !== null && JSON.stringify(a) === JSON.stringify(b) && p !== orderPriceKey(knownOrderPrice(e.orderPrice))
}

// Two identified rows of different identity are two orders: the heuristic passes may mark one against the other, never drop it.
const otherOrder = (f: RawFill, e: VrExisting): boolean => { const a = fillIdentity(f), b = entryIdentity(e); return a !== null && b !== null && a !== b }

/**
 * A stored waiting or rejected row as a fill read again, the one conversion for the list's marks and an edit's: `fillIdentity(storedFill(r))` is
 * `entryIdentity` of the row. A stored null order price with an order type, ordered shares and order time is a market order, so it reads `0`
 * (`none`); a row whose date was not read has no date, so no identity.
 */
export function storedFill(r: Pick<VrPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'dateRead' | 'orderPrice' | 'orderType' | 'orderedShares' | 'orderTime'>): RawFill {
  const market = (r.orderPrice === null || r.orderPrice <= 0n) && !!r.orderType && r.orderedShares !== null && !!r.orderTime
  return {
    side: r.side, ticker: '', shares: r.shares, price: formatUsd(r.price), ...(r.dateRead ? { date: r.filledOn } : {}),
    ...(r.fee === null ? {} : { fee: formatUsd(BigInt(r.fee) * 100n) }),
    ...(r.orderPrice !== null && r.orderPrice > 0n ? { orderPrice: formatUsd(r.orderPrice) } : market ? { orderPrice: '0' } : {}),
    ...(r.orderType === null ? {} : { orderType: r.orderType }), ...(r.orderedShares === null ? {} : { orderedShares: r.orderedShares }),
    ...(r.orderTime === null ? {} : { orderTime: r.orderTime }),
  }
}

const feeOf = (fee: string | null | undefined): bigint | null => {
  if (fee == null || fee === '') return null
  try { return parseUsd(fee) } catch { return null }
}

/**
 * The one rule for copies, used at intake (`copiesOf`) and by Confirm all (`copiesAmong`): of the rows with one identity key, executed shares and
 * price, one is kept and the others are copies; the kept one has a fee read, then the lowest fee, then the lowest index. A row with no key (no full
 * identity) is never a copy. Answers the indexes of the copies.
 */
export function copyIndexes(items: readonly { key: string | null; shares: number; price: bigint; fee: bigint | null }[]): Set<number> {
  const groups = new Map<string, number[]>()
  items.forEach((x, i) => {
    if (x.key === null) return
    const g = JSON.stringify([x.key, x.shares, x.price.toString()])
    groups.set(g, [...(groups.get(g) ?? []), i])
  })
  const out = new Set<number>()
  for (const idx of groups.values()) {
    const sorted = [...idx].sort((a, b) => {
      const fa = items[a]!.fee, fb = items[b]!.fee
      return fa === fb ? a - b : fa === null ? 1 : fb === null ? -1 : fa < fb ? -1 : 1
    })
    sorted.slice(1).forEach((i) => out.add(i))
  }
  return out
}

const copiesOf = (incoming: readonly RawFill[], keys: readonly (string | null)[]): Set<number> =>
  copyIndexes(incoming.map((f, i) => ({ key: keys[i] ?? null, shares: f.shares, price: parseUsd(f.price), fee: feeOf(f.fee) })))

export function matchVrCapture(existing: readonly VrExisting[], incoming: readonly RawFill[], today: ISODate): VrCaptureMatch {
  const keys = incoming.map(fillIdentity)
  const copy = copiesOf(incoming, keys)
  const seen = new Map<string, number>()
  keys.forEach((k, i) => { if (k !== null && !copy.has(i)) seen.set(k, (seen.get(k) ?? 0) + 1) })
  const entries = existing.map((e) => ({ e, key: entryIdentity(e) })).sort((a, b) => KIND_ORDER[a.e.kind] - KIND_ORDER[b.e.kind])

  const decided = new Map<number, { entry: VrExisting; updates: boolean }>()
  const claimed = new Set<string>()
  incoming.forEach((f, i) => {
    const key = keys[i]!
    if (key === null || copy.has(i) || seen.get(key) !== 1) return
    const same = entries.filter((x) => x.key === key).map((x) => x.e)
    if (same.length === 0) return
    const price = parseUsd(f.price)
    // The executed shares of one order only grow: fewer than the largest entry of the identity is an older view of it, shown, never an update.
    const largest = same.reduce((a, e) => (e.shares > a.shares ? e : a))
    const exact = same.find((e) => e.shares === f.shares && e.price === price)
    decided.set(i, f.shares < largest.shares ? { entry: largest, updates: false } : exact ? { entry: exact, updates: false } : { entry: same[0]!, updates: true })
    claimed.add(key)
  })

  // The entries of a claimed identity are accounted for; the heuristic passes see the rest of the entries and the rest of the fills.
  // Identified fills are offered first, by identity: they may drop against fewer entries. The passes sort the fills canonically (stable), so this
  // order only breaks ties between equal fills.
  const rest = incoming.map((_, i) => i).filter((i) => !decided.has(i) && !copy.has(i))
    .sort((a, b) => ((keys[a] === null ? 1 : 0) - (keys[b] === null ? 1 : 0)) || ((keys[a] ?? '') < (keys[b] ?? '') ? -1 : (keys[a] ?? '') > (keys[b] ?? '') ? 1 : 0))
  const heuristic = matchVrFillsUsing(existing.filter((e) => !claimed.has(entryIdentity(e) ?? '')), rest.map((i) => incoming[i]!), today, otherOrder)
  const kept = new Map(heuristic.rows.map((r) => [rest[r.index]!, r]))
  const dropped = new Map(heuristic.drops.map((d) => [rest[d.index]!, d.entry]))

  // A fill nothing else marked, of the order of an entry (side, day, type, ordered shares, time) under another order price, cites that entry.
  const nearEntry = (f: RawFill) => entries.map((x) => x.e).find((e) => nearIdentity(f, e))
  const rows: VrCaptureMatch['rows'] = []
  const drops: VrCaptureMatch['drops'] = []
  const copies: RawFill[] = []
  incoming.forEach((fill, i) => {
    const d = decided.get(i)
    if (copy.has(i)) copies.push(fill)
    else if (d?.updates) rows.push({ fill, dupPrice: d.entry.price, mark: markOf(d.entry), updates: d.entry })
    else if (d) drops.push({ fill, entry: d.entry, by: 'identity' })
    else if (dropped.has(i)) drops.push({ fill, entry: dropped.get(i)!, by: 'match' })
    else {
      const near = nearEntry(fill)
      const mark = kept.get(i)!.mark ?? (near ? markOf(near) : null)
      rows.push({ fill, dupPrice: mark?.price ?? null, mark, updates: null })
    }
  })
  return { rows, drops, copies }
}
