import { addDays, isTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'

// Matches the fills of a VR screenshot against what the run already has, by side, date, shares, price and the order price
// the single-day view shows (see the spec, "VR intake" rule 2). A fill is dropped only when nothing tells it apart from an
// entry; a mark is the safe direction (it guards the single confirm, and the view holds a marked row back as hand-only). Pure: no repository, no mean reversion code.
//  - Only drops use an entry up. Marks never do, so several fills can be marked against one entry and a duplicate cannot
//    come back unmarked because another fill took the entry first.
//  - Drops are decided in a canonical order of the fills, never in screenshot order, so the result does not depend on
//    the order of the rows (the kept rows still come back in screenshot order).
//  - A rejected entry marks only where both order prices are known, so a rejected fill read again with a misread cannot
//    return as a plain row, while an unknown order price never marks against it, except in mark D below (a fill that a
//    limit entry of its lot kept from dropping).
//  - A fill whose order price is unknown drops against an entry whose order price is known only when the fills of that lot
//    are at least as many as the entries; otherwise it cannot be told from a new rung of the lot and is marked.
//  - A market fill (an order price that reads 0) drops only against an entry without an order price; against a limit
//    entry of the same lot it is marked.
//  - A booked fill a person typed (source not a capture) without an order price has no rung to compare: a fill with a known
//    order price, or a market fill, never drops against it (it may be another rung) and is marked instead, citing the typed fill.
//  - The same side, day and price as an entry but other shares, either order price unknown, is marked (mark C-prime).
//  - A fill equal to an entry but for a day within MARK_TRADING_DAYS trading days, under the same known order price, is
//    marked (a misread date). A fill priced beyond its own limit (a buy above it, a sell below it) is marked at its own price.
//  - Last, twins: kept fills of one screenshot with the same side, date and known order price are most likely one row read
//    twice, so all but the first (in canonical order, a dropped fill included) are marked, citing the first. Nothing is
//    dropped or used up by this.

export interface VrExisting {
  kind: 'booked' | 'waiting' | 'rejected'
  side: 'buy' | 'sell'; shares: number; price: bigint; filledOn: ISODate
  orderPrice: bigint | null
  // The entry's own id (a fill's or a waiting row's) and the order identity stored with it; the heuristic passes ignore them.
  id?: number; orderType?: string | null; orderedShares?: number | null; orderTime?: string | null
  // A booked fill's origin: a typed fill ('manual') without an order price cannot tell which rung a screenshot fill is; unset reads as typed.
  source?: 'manual' | 'capture'
}
/** What a mark cites: a booked, waiting or rejected entry, another fill of the same screenshot (twin), an entry of another day (near-day) or the fill's own price beyond its order price (impossible). */
export type VrMarkKind = 'booked' | 'waiting' | 'rejected' | 'twin' | 'near-day' | 'impossible'

/** A duplicate mark: the price it shows and what it cites (the cited entry's day, shares and known order price; an impossible price cites the fill itself). */
export interface VrMark { kind: VrMarkKind; price: bigint; on: ISODate; shares: number; orderPrice: bigint | null }

export interface VrMatch {
  rows: { fill: RawFill; dupPrice: bigint | null; mark: VrMark | null }[]
  dropped: number
  /** The fills dropped, each with the entry it used. */
  drops: { fill: RawFill; entry: VrExisting }[]
}

/** An order price that is present and not zero (a market order shows 0); anything else is unknown. */
export function knownOrderPrice(v: string | bigint | null | undefined): bigint | null {
  if (v === null || v === undefined || v === '') return null
  let p: bigint
  if (typeof v === 'bigint') p = v
  else {
    try { p = parseUsd(v) } catch { return null }
  }
  return p > 0n ? p : null
}

/** Whether the order price read is a market order's 0, as against missing, empty or unreadable. */
export function isMarketOrderPrice(v: string | null | undefined): boolean {
  if (v === null || v === undefined || v === '') return false
  try { return parseUsd(v) === 0n } catch { return false }
}

/** The mark that cites an entry: its price, day, shares and known order price. */
export const markOf = (e: VrExisting, kind: VrMarkKind = e.kind): VrMark => ({ kind, price: e.price, on: e.filledOn, shares: e.shares, orderPrice: knownOrderPrice(e.orderPrice) })

export const MARK_TRADING_DAYS = 5

/** The trading days after `from` up to and including `to` (either order), the day itself excluded; null past a window that cannot hold the limit. */
export function tradingDaysApart(a: ISODate, b: ISODate): number | null {
  const [from, to] = a <= b ? [a, b] : [b, a]
  let n = 0
  for (let d = addDays(from, 1), i = 0; d <= to; d = addDays(d, 1), i++) {
    if (i > 20) return null
    if (isTradingDay(d)) n++
  }
  return n
}

interface Entry extends VrExisting { used: boolean; src: VrExisting }
interface Incoming {
  fill: RawFill; index: number; side: 'buy' | 'sell'; shares: number; price: bigint; date: ISODate; op: bigint | null; market: boolean
  out: 'drop' | VrMark | null | undefined; by?: VrExisting
}

export const KIND_ORDER = { booked: 0, waiting: 1, rejected: 2 } as const

/** What `matchVrFillsUsing` answers: the kept rows (with the index of the incoming fill) and the dropped fills with the entry each used. */
export interface VrMatchUsing {
  rows: { fill: RawFill; dupPrice: bigint | null; mark: VrMark | null; index: number }[]
  drops: { fill: RawFill; index: number; entry: VrExisting }[]
}

export function matchVrFills(existing: readonly VrExisting[], incoming: readonly RawFill[], today: ISODate): VrMatch {
  const m = matchVrFillsUsing(existing, incoming, today)
  return { rows: m.rows.map(({ fill, dupPrice, mark }) => ({ fill, dupPrice, mark })), dropped: m.drops.length, drops: m.drops.map(({ fill, entry }) => ({ fill, entry })) }
}

/** `noDrop(fill, entry)` true: the fill may be marked against the entry but never dropped against it (two different orders). */
export type VrNoDrop = (fill: RawFill, entry: VrExisting) => boolean

export function matchVrFillsUsing(existing: readonly VrExisting[], incoming: readonly RawFill[], today: ISODate, noDrop?: VrNoDrop): VrMatchUsing {
  const entries: Entry[] = existing.map((e) => ({ ...e, orderPrice: knownOrderPrice(e.orderPrice), used: false, src: e }))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
  const all: Incoming[] = incoming.map((fill, index) => ({
    fill, index, side: fill.side, shares: fill.shares, price: parseUsd(fill.price), date: fill.date ?? today, op: knownOrderPrice(fill.orderPrice),
    market: isMarketOrderPrice(fill.orderPrice), out: undefined,
  }))
  const key = (x: Incoming) => JSON.stringify([x.side, x.date, x.fill.date == null, x.shares, x.price.toString(), x.market ? 0 : 1, x.op?.toString() ?? '', x.fill.fee ?? ''])
  const canonical = [...all].sort((a, b) => { const ka = key(a), kb = key(b); return ka < kb ? -1 : ka > kb ? 1 : 0 })

  const sameDay = (x: Incoming, e: Entry) => e.side === x.side && e.filledOn === x.date
  const sameFill = (x: Incoming, e: Entry) => sameDay(x, e) && e.shares === x.shares && e.price === x.price
  const lot = (x: { side: string; date: string; shares: number; price: bigint }) => JSON.stringify([x.side, x.date, x.shares, x.price.toString()])
  // The lots whose fills without an order price are at least as many as the limit entries the first two passes left: the
  // fills can be told to be those entries' own, so they may drop against them. Fewer, and a fill may be a new rung.
  const coveredLots = (): Set<string> => {
    const unknown = new Map<string, number>(), limit = new Map<string, number>()
    for (const x of all) if (x.out === undefined && x.op === null && !x.market) unknown.set(lot(x), (unknown.get(lot(x)) ?? 0) + 1)
    for (const e of entries) {
      if (e.used || e.orderPrice === null) continue
      const k = lot({ ...e, date: e.filledOn })
      limit.set(k, (limit.get(k) ?? 0) + 1)
    }
    return new Set([...unknown].filter(([k, n]) => n >= (limit.get(k) ?? 0)).map(([k]) => k))
  }
  let covered = new Set<string>()
  // A typed fill without an order price: its rung is unknown, so a fill that shows a rung (a known order price, or a market order) is not its copy.
  const typedNoOp = (e: Entry) => e.kind === 'booked' && e.source !== 'capture' && e.orderPrice === null
  const drops: ((x: Incoming, e: Entry) => boolean)[] = [
    (x, e) => sameFill(x, e) && x.op !== null && e.orderPrice === x.op,
    (x, e) => sameFill(x, e) && x.op !== null && e.orderPrice === null && !typedNoOp(e),
    (x, e) => sameFill(x, e) && x.op === null && (e.orderPrice === null ? !(x.market && typedNoOp(e)) : !x.market && covered.has(lot(x))),
  ]
  drops.forEach((pass, i) => {
    if (i === 2) covered = coveredLots()
    for (const x of canonical) {
      if (x.out !== undefined) continue
      const ok = (c: Entry) => !c.used && pass(x, c) && !(noDrop?.(x.fill, c.src) ?? false)
      const e = entries.find((c) => c.orderPrice === null && ok(c)) ?? entries.find(ok)
      if (e) { e.used = true; x.out = 'drop'; x.by = e.src }
    }
  })

  // A rejected entry takes part only where both order prices are known.
  const kindOk = (e: Entry, bothKnown: boolean) => e.kind !== 'rejected' || bothKnown
  const markA = (x: Incoming, e: Entry) => kindOk(e, true) && sameDay(x, e) && x.op !== null && e.orderPrice === x.op
  const markB = (x: Incoming, e: Entry) =>
    kindOk(e, true) && !e.used && sameFill(x, e) && x.op !== null && e.orderPrice !== null && e.orderPrice !== x.op
  const markC = (x: Incoming, e: Entry) =>
    kindOk(e, false) && !e.used && sameDay(x, e) && e.shares === x.shares && e.price !== x.price && (x.op === null || e.orderPrice === null)
  // The same fill that the drops left, because its order price cannot be told from the entry's: no order price against a
  // limit entry the unknowns of the lot do not cover, or a market order against a limit entry.
  const markD = (x: Incoming, e: Entry) => !e.used && sameFill(x, e) && x.op === null && e.orderPrice !== null
  // The same day and price but other shares, an order price unknown on either side (a partial fill, a re-read with a misread quantity).
  const markCPrime = (x: Incoming, e: Entry) =>
    kindOk(e, false) && !e.used && sameDay(x, e) && e.shares !== x.shares && e.price === x.price && (x.op === null || e.orderPrice === null)
  // The same fill as a typed fill without an order price, shown with a rung or as a market order: kept, citing the typed fill.
  const markTyped = (x: Incoming, e: Entry) => !e.used && typedNoOp(e) && sameFill(x, e) && (x.op !== null || x.market)
  const markNear = (x: Incoming, e: Entry) =>
    x.op !== null && e.orderPrice === x.op && e.side === x.side && e.shares === x.shares && e.price === x.price && e.filledOn !== x.date &&
    (tradingDaysApart(e.filledOn, x.date) ?? Infinity) <= MARK_TRADING_DAYS
  const impossible = (x: Incoming) => x.op !== null && (x.side === 'buy' ? x.price > x.op : x.price < x.op)
  for (const x of all) {
    if (x.out !== undefined) continue
    const near = entries.find((e) => markNear(x, e))
    const cite = entries.find((e) => markA(x, e)) ?? entries.find((e) => markB(x, e)) ?? near
      ?? entries.find((e) => markC(x, e)) ?? entries.find((e) => markCPrime(x, e)) ?? entries.find((e) => markD(x, e))
      ?? entries.find((e) => markTyped(x, e))
    x.out = cite ? markOf(cite, cite === near ? 'near-day' : cite.kind)
      : impossible(x) ? { kind: 'impossible', price: x.price, on: x.date, shares: x.shares, orderPrice: x.op } : null
  }

  // Twins: the first of each group (canonical order) stays as it is; the others, if still unmarked, cite it.
  const leaders = new Map<string, Incoming>()
  for (const x of canonical) {
    if (x.op === null) continue
    const group = JSON.stringify([x.side, x.date, x.op.toString()])
    const leader = leaders.get(group)
    if (leader === undefined) leaders.set(group, x)
    else if (x.out === null) x.out = { kind: 'twin', price: leader.price, on: leader.date, shares: leader.shares, orderPrice: leader.op }
  }

  return {
    rows: all.filter((x) => x.out !== 'drop').map((x) => {
      const mark = x.out as VrMark | null
      return { fill: x.fill, dupPrice: mark?.price ?? null, mark, index: x.index }
    }),
    drops: all.filter((x) => x.out === 'drop').map((x) => ({ fill: x.fill, index: x.index, entry: x.by! })),
  }
}
