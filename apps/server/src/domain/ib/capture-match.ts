import type { ISODate } from '@st/core'
import { formatUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import type { IbPendingRow } from './repo-types'

export interface IbExisting {
  kind: 'booked' | 'waiting' | 'rejected'
  /** The row's id, for the record of a fill dropped against it. */
  id?: number
  side: 'buy' | 'sell'; shares: number; price: bigint; filledOn: ISODate
  orderPrice: bigint | null
}
/** `drops`: the fills dropped as already known, each with the entry it matched (`dropped` is their count). */
export interface IbMatch { rows: { fill: RawFill; dupPrice: bigint | null }[]; dropped: number; drops: { fill: RawFill; entry: IbExisting }[] }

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

interface Entry extends IbExisting { used: boolean }
interface Incoming { fill: RawFill; side: 'buy' | 'sell'; shares: number; price: bigint; date: ISODate; op: bigint | null; out: 'drop' | bigint | null | undefined; against?: Entry }

const KIND_ORDER = { booked: 0, waiting: 1, rejected: 2 } as const

/** The matching of a screenshot's fills against what the run already has. Same side, day, shares and price under different known order prices is not marked: every LOC order of a side fills at the same close and every ladder row is one share, so that is the normal case. */
export function matchIbFills(existing: readonly IbExisting[], incoming: readonly RawFill[], today: ISODate): IbMatch {
  const entries: Entry[] = existing.map((e) => ({ ...e, orderPrice: knownOrderPrice(e.orderPrice), used: false }))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
  const all: Incoming[] = incoming.map((fill) => ({
    fill, side: fill.side, shares: fill.shares, price: parseUsd(fill.price), date: fill.date ?? today, op: knownOrderPrice(fill.orderPrice), out: undefined,
  }))
  const key = (x: Incoming) => JSON.stringify([x.side, x.date, x.fill.date == null, x.shares, x.price.toString(), x.op?.toString() ?? '', x.fill.fee ?? ''])
  const canonical = [...all].sort((a, b) => { const ka = key(a), kb = key(b); return ka < kb ? -1 : ka > kb ? 1 : 0 })

  const sameDay = (x: Incoming, e: Entry) => e.side === x.side && e.filledOn === x.date
  const sameFill = (x: Incoming, e: Entry) => sameDay(x, e) && e.shares === x.shares && e.price === x.price
  const drops: ((x: Incoming, e: Entry) => boolean)[] = [
    (x, e) => sameFill(x, e) && x.op !== null && e.orderPrice === x.op,
    (x, e) => sameFill(x, e) && x.op !== null && e.orderPrice === null,
    (x, e) => sameFill(x, e) && x.op === null,
  ]
  for (const pass of drops) {
    for (const x of canonical) {
      if (x.out !== undefined) continue
      const e = entries.find((c) => !c.used && pass(x, c))
      if (e) { e.used = true; x.out = 'drop'; x.against = e }
    }
  }

  // A rejected entry takes part only where both order prices are known.
  const kindOk = (e: Entry, bothKnown: boolean) => e.kind !== 'rejected' || bothKnown
  const markA = (x: Incoming, e: Entry) => kindOk(e, true) && sameDay(x, e) && x.op !== null && e.orderPrice === x.op
  const markC = (x: Incoming, e: Entry) =>
    kindOk(e, false) && !e.used && sameDay(x, e) && e.shares === x.shares && e.price !== x.price && (x.op === null || e.orderPrice === null)
  for (const x of all) {
    if (x.out !== undefined) continue
    const cite = entries.find((e) => markA(x, e)) ?? entries.find((e) => markC(x, e))
    x.out = cite ? cite.price : null
  }

  // Twins: the first of each group (canonical order) stays as it is; the others, if still unmarked, cite it.
  const leaders = new Map<string, Incoming>()
  for (const x of canonical) {
    if (x.out === 'drop' || x.op === null) continue
    const group = JSON.stringify([x.side, x.date, x.op.toString()])
    const leader = leaders.get(group)
    if (leader === undefined) leaders.set(group, x)
    else if (x.out === null) x.out = leader.price
  }

  return {
    rows: all.filter((x) => x.out !== 'drop').map((x) => ({ fill: x.fill, dupPrice: x.out as bigint | null })),
    dropped: all.filter((x) => x.out === 'drop').length,
    drops: all.filter((x) => x.out === 'drop').map((x) => ({ fill: x.fill, entry: x.against! })),
  }
}

/** A booked fill, a waiting row or a rejected row as an entry of the match. */
export const existingEntry = (kind: IbExisting['kind']) => (r: Omit<IbExisting, 'kind'>): IbExisting =>
  ({ kind, ...(r.id === undefined ? {} : { id: r.id }), side: r.side, shares: r.shares, price: r.price, filledOn: r.filledOn, orderPrice: r.orderPrice })

/** A waiting row as the fill the match takes, with the day it is dated. */
export const rowAsFill = (r: Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'filledOn' | 'orderPrice'>, ticker: string): RawFill => ({
  side: r.side, ticker, shares: r.shares, price: formatUsd(r.price), date: r.filledOn,
  ...(r.orderPrice === null ? {} : { orderPrice: formatUsd(r.orderPrice) }),
})
