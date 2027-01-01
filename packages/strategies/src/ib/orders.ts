import { ceilDiv, floorCents, roundDiv } from '@st/core/money'
import { big, num, reverseStarPrice, starPpm, starPrice } from './math'
import { ibExplain } from './explain'
import type { IbExplainStep, IbTrace } from './explain'
import type { IbCycleParams, IbDayKind, IbMorning, IbShaping, IbWarning } from './types'

export interface IbRef { price: bigint; source: 'premarket' | 'regular' | 'provisional-close' }
export type IbOrderKind = 'main' | 'average' | 'ladder' | 'quarter' | 'take-profit' | 'reverse-sell' | 'reverse-buy'
export type IbOrderType = 'loc' | 'moc' | 'limit'
export type IbRemark = 'above-range' | 'below-range' | 'forced-minimum' | 'big-number'
export interface IbOrder { side: 'buy' | 'sell'; type: IbOrderType; kind: IbOrderKind; price: bigint | null; shares: number; remarks: IbRemark[] }
export interface IbPlanInput { cycle: IbCycleParams; ref: IbRef; shaping: IbShaping; costPpm: number }
export interface IbPlan {
  kind: IbDayKind
  orders: IbOrder[]
  starPrice: bigint | null
  starPpm: number | null
  buyAmountCents: number
  warnings: IbWarning[]
  explain: IbExplainStep[]
}

const M = 1_000_000n
const CENT = 100n

interface Budget { source: 'budget' | 'all-cash' | 'quarter-cash' | 'quarter-capped'; cents: number; bnNum: bigint; bnDen: bigint }
interface Day { buys: IbOrder[]; sells: IbOrder[] }
interface Ctx { m: IbMorning; input: IbPlanInput; trace: IbTrace; warn: (w: IbWarning) => void }

/** The order kinds the engine sends as a market order (type `moc`, no price): a fill of such a kind with no order price is a market order. */
export const IB_MARKET_KINDS = ['reverse-sell'] as const satisfies readonly IbOrderKind[]

const order = (side: 'buy' | 'sell', type: IbOrderType, kind: IbOrderKind, price: bigint | null, shares: bigint | number, remarks: IbRemark[] = []): IbOrder =>
  ({ side, type, kind, price, shares: typeof shares === 'bigint' ? num(shares) : shares, remarks })

function budget(m: IbMorning, cycle: IbCycleParams, costPpm: number, reverse: boolean): Budget {
  const cash = big('cashCents', m.books.cashCents)
  const left = BigInt(cycle.splits) * m.t.den - m.t.num
  let source: Budget['source']
  let top: bigint
  let den: bigint
  if (reverse && left <= 4n * m.t.den) {
    source = 'quarter-cash'
    top = cash
    den = 4n
  } else if (!reverse && left <= m.t.den) {
    source = 'all-cash'
    top = cash
    den = 1n
  } else {
    source = reverse ? 'quarter-capped' : 'budget'
    top = cash * m.t.den
    den = left
  }
  return { source, cents: num(roundDiv(top, den)), bnNum: top * CENT * M, bnDen: den * (M + big('costPpm', costPpm)) }
}

function ladder(b: Budget, from: bigint, ref: bigint, shaping: IbShaping): bigint[] {
  const out: bigint[] = []
  const lowest = ref * (M - big('ladderCoverPpm', shaping.ladderCoverPpm))
  for (let k = from; out.length < shaping.ladderMaxRows; k++) {
    const p = floorCents(b.bnNum / (b.bnDen * k))
    if (p <= 0n || p * M < lowest) break
    out.push(p)
  }
  return out
}

function midBig(ref: bigint, mainPrice: bigint, shaping: IbShaping): bigint | null {
  if (mainPrice * M <= ref * (M + big('acceptancePpm', shaping.acceptancePpm))) return null
  return roundDiv(ref * (M + big('midBigPpm', shaping.midBigPpm)), M * CENT) * CENT
}

function capRows(c: Ctx, rows: IbOrder[], cap: bigint | null): IbOrder[] {
  const main = rows[0]
  if (cap === null || !main) return rows
  const above = rows.filter((o) => o.price! > cap)
  if (above.length === 0) return rows
  const merged = rows.filter((o) => o.price! >= cap)
  const shares = merged.reduce((s, o) => s + o.shares, 0)
  c.trace.big = { price: cap, shares, rows: above.length }
  return [{ ...main, price: cap, shares, remarks: [...main.remarks, 'big-number'] }, ...rows.filter((o) => o.price! < cap)]
}

function addLadder(c: Ctx, b: Budget, from: bigint, rows: IbOrder[]): void {
  const prices = ladder(b, from, c.input.ref.price, c.input.shaping)
  for (const p of prices) rows.push(order('buy', 'loc', 'ladder', p, 1))
  if (prices.length > 0) c.trace.ladder = { rows: prices.length, top: prices[0]!, bottom: prices.at(-1)! }
}

function setBudget(c: Ctx, b: Budget, buys: IbOrder[]): void {
  if (buys.length > 0) c.trace.budget = { source: b.source, cents: b.cents, netCents: roundDiv(b.bnNum, b.bnDen * CENT) }
}

function normalDay(c: Ctx): Day {
  const { m, input: { cycle, ref, shaping, costPpm } } = c
  const b = budget(m, cycle, costPpm, false)
  const first = m.kind === 'first-buy'
  const day: Day = { buys: [], sells: [] }
  let mainPrice: bigint
  let s: bigint | null = null
  if (first) {
    mainPrice = roundDiv(ref.price * (M + big('firstBigPpm', shaping.firstBigPpm)), M * CENT) * CENT
  } else {
    s = starPrice(m.books.avg, m.t, cycle.splits, cycle.volatilityPpm)
    mainPrice = s - CENT
    c.trace.star = s
    c.trace.starPpm = starPpm(m.t, cycle.splits, cycle.volatilityPpm)
  }
  const cap = first ? null : midBig(ref.price, mainPrice, shaping)
  const effective = cap !== null && cap < mainPrice ? cap : mainPrice
  const cash = big('cashCents', m.books.cashCents)
  if (cash <= 0n || effective <= 0n || effective * (M + big('costPpm', costPpm)) > cash * CENT * M) {
    c.warn('no-cash')
  } else {
    const half = m.kind === 'first-half' ? 2n : 1n
    const raw = b.bnNum / (half * b.bnDen * mainPrice)
    const n1 = raw < 1n ? 1n : raw
    const rows = [order('buy', 'loc', 'main', mainPrice, n1, raw < 1n ? ['forced-minimum'] : [])]
    if (raw < 1n) c.warn('forced-minimum')
    c.trace.main = { basis: first ? 'first' : 'star', price: mainPrice, shares: num(n1) }
    let n2 = 0n
    const ac = floorCents(m.books.avg)
    if (m.kind === 'first-half' && ac > 0n) {
      n2 = b.bnNum / (b.bnDen * ac) - n1
      if (n2 > 0n) {
        rows.push(order('buy', 'loc', 'average', ac, n2))
        c.trace.average = { price: ac, shares: num(n2) }
      } else {
        n2 = 0n
      }
    }
    addLadder(c, b, n1 + n2 + 1n, rows)
    day.buys = capRows(c, rows, cap)
    setBudget(c, b, day.buys)
  }
  const held = big('shares', m.books.shares)
  if (!first && held > 0n && s !== null) {
    const q = held / 4n
    if (q >= 1n) day.sells.push(order('sell', 'loc', 'quarter', s, q))
    const tp = ceilDiv(m.books.avg * (M + big('takeProfitPpm', shaping.takeProfitPpm)), M * CENT) * CENT
    day.sells.push(order('sell', shaping.takeProfitType === 'loc' ? 'loc' : 'limit', 'take-profit', tp, held - q))
  }
  return day
}

function reverseDay(c: Ctx): Day {
  const { m, input: { cycle, ref, shaping, costPpm } } = c
  const day: Day = { buys: [], sells: [] }
  if (m.prevCloses.length === 0) {
    c.warn('missing-close')
    return day
  }
  if (m.prevCloses.length < 5) c.warn('short-closes')
  if (m.gapCloses) c.warn('gap-closes')
  const s = reverseStarPrice(m.prevCloses)
  c.trace.star = s
  c.trace.closes = m.prevCloses
  const held = big('shares', m.books.shares)
  if (held <= 0n) return day
  const half = 2n * held / BigInt(cycle.splits)
  const qs = half < 1n ? 1n : half
  const b = budget(m, cycle, costPpm, true)
  const price = s - CENT
  const nb = m.books.cashCents > 0 && price > 0n ? b.bnNum / (b.bnDen * price) : 0n
  if (m.reverseDay === 1 || nb < 1n) {
    day.sells.push(order('sell', 'moc', 'reverse-sell', null, qs))
    return day
  }
  const rows = [order('buy', 'loc', 'reverse-buy', price, nb)]
  c.trace.main = { basis: 'reverse', price, shares: num(nb) }
  addLadder(c, b, nb + 1n, rows)
  day.buys = capRows(c, rows, midBig(ref.price, price, shaping))
  setBudget(c, b, day.buys)
  day.sells.push(order('sell', 'loc', 'reverse-sell', s, qs))
  return day
}

function markRange(orders: IbOrder[], ref: bigint, acceptancePpm: number): void {
  const low = ref * (M - big('acceptancePpm', acceptancePpm))
  const high = ref * (M + big('acceptancePpm', acceptancePpm))
  for (const o of orders) {
    if (o.price === null) continue
    if (o.side === 'buy' && o.price * M < low) o.remarks.push('below-range')
    if (o.side === 'sell' && o.price * M > high) o.remarks.push('above-range')
  }
}

export function ibPlan(m: IbMorning, i: IbPlanInput): IbPlan {
  if (i.ref.price <= 0n) throw new RangeError('ref.price must be above 0')
  const warnings: IbWarning[] = [...m.warnings]
  const warn = (w: IbWarning): void => { if (!warnings.includes(w)) warnings.push(w) }
  const trace: IbTrace = { m, input: i, orders: [], warnings, budget: null, star: null, starPpm: null, closes: null, main: null, average: null, ladder: null, big: null }
  if (m.kind === 'held' || m.kind === 'cycle-ended') {
    return { kind: m.kind, orders: [], starPrice: null, starPpm: null, buyAmountCents: 0, warnings, explain: [{ code: 'mode', params: { kind: m.kind } }] }
  }
  const day = m.kind === 'reverse' ? reverseDay({ m, input: i, trace, warn }) : normalDay({ m, input: i, trace, warn })
  const buys = [...day.buys].sort((a, z) => (a.price! < z.price! ? 1 : a.price! > z.price! ? -1 : 0))
  trace.orders = [...buys, ...day.sells]
  markRange(trace.orders, i.ref.price, i.shaping.acceptancePpm)
  return {
    kind: m.kind,
    orders: trace.orders,
    starPrice: trace.star,
    starPpm: trace.starPpm,
    buyAmountCents: trace.budget?.cents ?? 0,
    warnings,
    explain: ibExplain(trace),
  }
}
