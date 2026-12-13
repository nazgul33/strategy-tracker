import { roundDiv } from '@st/core/money'
import type { ISODate } from '@st/core'
import { big, num } from './math'
import type { IbDayPlace } from './take-profit'
import type { IbBooks, IbCorrection, IbCycleParams, IbFill, IbFrac } from './types'

type Event = { date: ISODate; rank: number; place: number; id: number } & ({ fill: IbFill } | { corr: IbCorrection })

const PLACE_RANK: Record<IbDayPlace, number> = { 'before-close': 0, close: 1, 'after-close': 2 }

/** T in billionths is how finely a sell or a cash correction rounds T; it keeps K's denominator within 10⁹ × the cash. */
const G = 1_000_000_000n

/**
 * `n` is the cycle's splits. T = N − K × cash with K = kn / kd: a buy only moves the cash, so T rises by exactly the
 * cash used; a sell or a cash correction sets K again so that T keeps its value (a sell: the share the remaining shares hold).
 * With no cash left K cannot hold T, so `tParked` keeps T itself, in billionths, after a sell or a cash correction; a buy that
 * leaves no cash makes T = N (`tParked` null).
 */
interface State {
  shares: bigint; avg: bigint; cash: bigint; fees: bigint; gross: bigint; buys: number; sells: number; n: bigint; kn: bigint; kd: bigint
  tParked: bigint | null
}

function tOf(s: State): IbFrac {
  if (s.cash <= 0n) return s.tParked === null ? { num: s.n, den: 1n } : { num: s.tParked, den: G }
  const num = s.n * s.kd - s.kn * s.cash
  if (num <= 0n) return { num: 0n, den: 1n }
  if (num >= s.n * s.kd) return { num: s.n, den: 1n }
  return { num, den: s.kd }
}

/** `tB`: T in billionths, clamped to 0..N × 10⁹. */
function setK(s: State, tB: bigint): void {
  const c = tB < 0n ? 0n : tB > s.n * G ? s.n * G : tB
  if (s.cash <= 0n) {
    s.kn = 0n
    s.kd = 1n
    s.tParked = c
    return
  }
  s.tParked = null
  s.kn = s.n * G - c
  s.kd = G * s.cash
}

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
      if (s.cash <= 0n) s.tParked = null
    } else {
      const t = tOf(s)
      const before = s.shares
      s.cash += cost - big('feeCents', f.feeCents)
      s.gross += roundDiv((f.price - s.avg) * n, 100n)
      s.shares -= n
      if (s.shares === 0n) s.avg = 0n
      s.sells++
      setK(s, before <= 0n || s.shares <= 0n ? 0n : roundDiv(t.num * G * s.shares, t.den * before))
    }
    return
  }
  const c = ev.corr
  if (c.kind === 'split') {
    const rn = big('ratioNum', c.ratioNum)
    const rd = big('ratioDen', c.ratioDen)
    const sharesBefore = s.shares
    const avgBefore = s.avg
    s.shares = (s.shares * rn) / rd
    s.avg = s.shares > 0n ? roundDiv(s.avg * rd, rn) : 0n
    if (sharesBefore > 0n && s.shares === 0n) {
      s.sells++
      s.gross -= roundDiv(sharesBefore * avgBefore, 100n)
    }
  } else if (c.kind === 'manual') {
    const sharesBefore = s.shares
    const avgBefore = s.avg
    s.shares = big('shares', c.shares)
    s.avg = s.shares > 0n ? c.avgPrice : 0n
    if (c.cashCents !== undefined) {
      const t = tOf(s)
      const cash = big('cashCents', c.cashCents)
      s.cash += cash
      setK(s, roundDiv(t.num * G, t.den))
      s.gross += cash - roundDiv(sharesBefore * avgBefore - s.shares * c.avgPrice, 100n)
    }
    if (sharesBefore > 0n && s.shares === 0n) s.sells++
  } else if (c.kind === 'cash') {
    const t = tOf(s)
    s.cash += big('amountCents', c.amountCents)
    setK(s, roundDiv(t.num * G, t.den))
  }
}

function start(cycle: IbCycleParams): State {
  const pool = big('poolCents', cycle.poolCents)
  const n = BigInt(cycle.splits)
  return { shares: 0n, avg: 0n, cash: pool, fees: 0n, gross: 0n, buys: 0, sells: 0, n, kn: n, kd: pool, tParked: null }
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
    t: tOf(s),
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
