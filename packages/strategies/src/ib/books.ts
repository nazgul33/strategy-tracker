import { roundDiv } from '@st/core/money'
import type { ISODate } from '@st/core'
import { big, num } from './math'
import type { IbDayPlace } from './take-profit'
import type { IbBooks, IbCorrection, IbCycleParams, IbFill } from './types'

type Event = { date: ISODate; rank: number; place: number; id: number } & ({ fill: IbFill } | { corr: IbCorrection })

const PLACE_RANK: Record<IbDayPlace, number> = { 'before-close': 0, close: 1, 'after-close': 2 }

interface State { shares: bigint; avg: bigint; cash: bigint; fees: bigint; gross: bigint; buys: number; sells: number }

function events(fills: readonly IbFill[], corrections: readonly IbCorrection[], morning?: ISODate): Event[] {
  const out: Event[] = []
  for (const corr of corrections) {
    if (morning === undefined || corr.effectiveOn <= morning) out.push({ date: corr.effectiveOn, rank: 0, place: 0, id: corr.id, corr })
  }
  for (const fill of fills) {
    if (morning === undefined || fill.filledOn < morning) out.push({ date: fill.filledOn, rank: 1, place: PLACE_RANK[fill.place ?? 'close'], id: fill.id, fill })
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.rank - b.rank || a.place - b.place || a.id - b.id))
}

function apply(s: State, ev: Event): void {
  if ('fill' in ev) {
    const f = ev.fill
    const n = big('shares', f.shares)
    const cost = roundDiv(f.price * n, 100n)
    s.fees += big('feeCents', f.feeCents)
    if (f.side === 'buy') {
      s.cash -= cost + big('feeCents', f.feeCents)
      s.avg = s.shares > 0n ? roundDiv(s.avg * s.shares + f.price * n, s.shares + n) : f.price
      s.shares += n
      s.buys++
    } else {
      s.cash += cost - big('feeCents', f.feeCents)
      s.gross += roundDiv((f.price - s.avg) * n, 100n)
      s.shares -= n
      if (s.shares === 0n) s.avg = 0n
      s.sells++
    }
    return
  }
  const c = ev.corr
  if (c.kind === 'split') {
    const rn = big('ratioNum', c.ratioNum)
    const rd = big('ratioDen', c.ratioDen)
    s.shares = (s.shares * rn) / rd
    s.avg = s.shares > 0n ? roundDiv(s.avg * rd, rn) : 0n
  } else if (c.kind === 'manual') {
    s.shares = big('shares', c.shares)
    s.avg = c.avgPrice
  } else if (c.kind === 'cash') {
    s.cash += big('amountCents', c.amountCents)
  }
}

function start(cycle: IbCycleParams): State {
  return { shares: 0n, avg: 0n, cash: big('poolCents', cycle.poolCents), fees: 0n, gross: 0n, buys: 0, sells: 0 }
}

function summary(s: State): IbBooks {
  return {
    shares: num(s.shares),
    avg: s.avg,
    cashCents: num(s.cash),
    feesCents: num(s.fees),
    realizedCents: num(s.gross - s.fees),
    buys: s.buys,
    sells: s.sells,
  }
}

export function ibBooks(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[], morning?: ISODate): IbBooks {
  const s = start(cycle)
  for (const ev of events(fills, corrections, morning)) apply(s, ev)
  return summary(s)
}

/**
 * `ibBooks(cycle, fills, corrections, morning)` for mornings that never go back, each step applying only the events it adds.
 * The events of a morning are the corrections dated on or before it and the fills dated before it. In the sorted list (by date, then
 * corrections before fills) that set is a prefix: everything dated before the morning, then the morning's own corrections. So each call
 * applies the next events of the one sorted list while they belong to the morning and answers the same books as a fresh `ibBooks`.
 */
export function ibBooksStepper(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[]): (morning: ISODate) => IbBooks {
  const all = events(fills, corrections)
  const s = start(cycle)
  let next = 0
  let last: ISODate | null = null
  return (morning) => {
    if (last !== null && morning < last) throw new RangeError(`morning ${morning} is before the previous morning ${last}`)
    last = morning
    for (; next < all.length; next++) {
      const ev = all[next]!
      if (!(ev.date < morning || (ev.date === morning && 'corr' in ev))) break
      apply(s, ev)
    }
    return summary(s)
  }
}

export function ibBookIssue(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[]): 'negative-shares' | 'negative-cash' | null {
  const s = start(cycle)
  const all = events(fills, corrections)
  for (let i = 0; i < all.length; i++) {
    apply(s, all[i]!)
    if (i + 1 < all.length && all[i + 1]!.date === all[i]!.date) continue
    if (s.shares < 0n) return 'negative-shares'
    if (s.cash < 0n) return 'negative-cash'
  }
  return null
}
