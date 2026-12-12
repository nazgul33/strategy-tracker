import type { ISODate } from '@st/core'
import { parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { KIND_ORDER, knownOrderPrice, matchVrFillsUsing, type VrExisting } from './capture-match'

// A screenshot fill's identity on its day is (date, order type, ordered shares, order price, order time); the ticker is the run's.
// A fill with one of them unread, or a market order's price of 0, is not identified and takes the heuristic passes of capture-match.ts.
// An identified fill is first compared with the identified entries (booked fills, waiting and rejected rows): the same identity with the
// same executed shares and price is the same row (dropped); the same identity with other executed shares or price is the same order read
// later, kept as a row that updates the entry. A fill of another identity than an identified entry is never dropped against it (it may be
// marked). Two incoming fills of one identity are twins: they skip this pass.

export interface VrCaptureMatch {
  /** In screenshot order; `updates` is the entry a kept row updates, else null. */
  rows: { fill: RawFill; dupPrice: bigint | null; updates: VrExisting | null }[]
  /** The fills dropped, each with the entry it matched (by identity or by the heuristic passes). */
  drops: { fill: RawFill; entry: VrExisting }[]
}

const identity = (date: string | null | undefined, type: string | null | undefined, shares: number | null | undefined, op: bigint | null, time: string | null | undefined): string | null =>
  date == null || !type || shares == null || op === null || !time ? null : JSON.stringify([date, type, shares, op.toString(), time])

export const fillIdentity = (f: RawFill): string | null => identity(f.date, f.orderType, f.orderedShares, knownOrderPrice(f.orderPrice), f.orderTime)
export const entryIdentity = (e: VrExisting): string | null => identity(e.filledOn, e.orderType, e.orderedShares, knownOrderPrice(e.orderPrice), e.orderTime)

// Two identified rows of different identity are two orders: the heuristic passes may mark one against the other, never drop it.
const otherOrder = (f: RawFill, e: VrExisting): boolean => { const a = fillIdentity(f), b = entryIdentity(e); return a !== null && b !== null && a !== b }

export function matchVrCapture(existing: readonly VrExisting[], incoming: readonly RawFill[], today: ISODate): VrCaptureMatch {
  const keys = incoming.map(fillIdentity)
  const seen = new Map<string, number>()
  for (const k of keys) if (k !== null) seen.set(k, (seen.get(k) ?? 0) + 1)
  const entries = existing.map((e) => ({ e, key: entryIdentity(e) })).sort((a, b) => KIND_ORDER[a.e.kind] - KIND_ORDER[b.e.kind])

  const decided = new Map<number, { entry: VrExisting; updates: boolean }>()
  const claimed = new Set<string>()
  incoming.forEach((f, i) => {
    const key = keys[i]!
    if (key === null || seen.get(key) !== 1) return
    const same = entries.filter((x) => x.key === key).map((x) => x.e)
    if (same.length === 0) return
    const price = parseUsd(f.price)
    const exact = same.find((e) => e.shares === f.shares && e.price === price)
    decided.set(i, exact ? { entry: exact, updates: false } : { entry: same[0]!, updates: true })
    claimed.add(key)
  })

  // The entries of a claimed identity are accounted for; the heuristic passes see the rest of the entries and the rest of the fills.
  // Identified fills go first, by identity: they may drop against fewer entries, so each takes an entry before an unidentified fill can, and
  // the outcome does not depend on the order of the rows (equal fills keep their order, which changes nothing).
  const rest = incoming.map((_, i) => i).filter((i) => !decided.has(i))
    .sort((a, b) => ((keys[a] === null ? 1 : 0) - (keys[b] === null ? 1 : 0)) || ((keys[a] ?? '') < (keys[b] ?? '') ? -1 : (keys[a] ?? '') > (keys[b] ?? '') ? 1 : 0))
  const heuristic = matchVrFillsUsing(existing.filter((e) => !claimed.has(entryIdentity(e) ?? '')), rest.map((i) => incoming[i]!), today, otherOrder)
  const kept = new Map(heuristic.rows.map((r) => [rest[r.index]!, r]))
  const dropped = new Map(heuristic.drops.map((d) => [rest[d.index]!, d.entry]))

  const rows: VrCaptureMatch['rows'] = []
  const drops: VrCaptureMatch['drops'] = []
  incoming.forEach((fill, i) => {
    const d = decided.get(i)
    if (d?.updates) rows.push({ fill, dupPrice: d.entry.price, updates: d.entry })
    else if (d) drops.push({ fill, entry: d.entry })
    else if (dropped.has(i)) drops.push({ fill, entry: dropped.get(i)! })
    else rows.push({ fill, dupPrice: kept.get(i)!.dupPrice, updates: null })
  })
  return { rows, drops }
}
