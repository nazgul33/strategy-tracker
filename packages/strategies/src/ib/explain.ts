import { formatUsd, roundDiv } from '@st/core/money'
import { big, formatT, reverseExitAbove } from './math'
import type { IbOrder, IbPlanInput } from './orders'
import { tenthsText } from './reverse'
import type { IbMorning, IbWarning } from './types'

export type IbExplainCode =
  | 'mode' | 'reverse-entered' | 'reverse-stay-test' | 't-running' | 'half' | 'cash' | 'buy-amount' | 'star' | 'star-reverse' | 'ref'
  | 'row-main' | 'row-average' | 'ladder' | 'big-number' | 'quarter' | 'take-profit' | 'reverse-sell' | 'warning'
  | 'assumed-day' | 'assumed-fill' | 'assumed-uncertain'
export interface IbExplainStep { code: IbExplainCode; params: Record<string, string | number> }

export interface IbTrace {
  m: IbMorning
  input: IbPlanInput
  orders: IbOrder[]
  warnings: IbWarning[]
  budget: { source: 'budget' | 'all-cash' | 'quarter-cash' | 'quarter-capped'; cents: number; netCents: bigint } | null
  star: bigint | null
  starPpm: number | null
  closes: bigint[] | null
  main: { basis: 'first' | 'star' | 'reverse'; price: bigint; shares: number } | null
  average: { price: bigint; shares: number } | null
  ladder: { rows: number; top: bigint; bottom: bigint } | null
  big: { price: bigint; shares: number; rows: number } | null
}

const M = 1_000_000n
const usd = (v: bigint | null): string => (v === null ? '' : formatUsd(v))
const dollars = (cents: number): string => formatUsd(big('cents', cents) * 100n)

export function ibExplain(x: IbTrace): IbExplainStep[] {
  const { m, input: { cycle, ref, shaping, costPpm } } = x
  const reverse = m.kind === 'reverse'
  const out: IbExplainStep[] = []
  const add = (code: IbExplainCode, params: Record<string, string | number>): void => { out.push({ code, params }) }
  const t = formatT(m.t)
  const order = (kind: IbOrder['kind']): IbOrder | undefined => x.orders.find((o) => o.kind === kind)

  add('mode', { kind: m.kind })
  if (reverse) {
    const line = reverseExitAbove(m.books.avg, cycle.volatilityPpm)
    const standard = (cycle.splits - 1) * 10
    const above = m.reverseAboveTenths ?? standard
    // Without the day and the reason the line would read blank, so it is left out.
    if (m.reverseEnteredOn !== null && m.reverseReason !== null) {
      const entered: Record<string, string | number> = { on: m.reverseEnteredOn, reason: m.reverseReason, day: m.reverseDay }
      if (m.reverseReason === 't' && above !== standard) entered.above = tenthsText(above)
      add('reverse-entered', entered)
    }
    add('reverse-stay-test', {
      lastClose: usd(m.lastClose),
      line: formatUsd(roundDiv(line.num, line.den)),
      oneShare: m.lastClose === null ? '' : formatUsd(roundDiv(m.lastClose * (M + big('costPpm', cycle.costPpm)), M)),
      t,
      tMax: above % 10 === 0 ? above / 10 : tenthsText(above),
    })
  }
  if (m.books.shares > 0) add('t-running', { t, n: cycle.splits })
  if (m.kind === 'first-half' || m.kind === 'second-half') {
    add('half', { t, half: cycle.splits / 2, which: m.kind === 'first-half' ? 'first' : 'second' })
  }
  add('cash', { cash: dollars(m.books.cashCents), surplus: dollars(cycle.surplusCents) })
  if (x.budget) {
    add('buy-amount', { source: x.budget.source, amount: dollars(x.budget.cents), feePpm: costPpm, net: formatUsd(x.budget.netCents * 100n) })
  }
  if (x.star !== null && x.starPpm !== null) {
    add('star', { cPpm: cycle.volatilityPpm, t, n: cycle.splits, starPpm: x.starPpm, avg: formatUsd(m.books.avg), star: formatUsd(x.star) })
  }
  if (x.closes !== null && x.star !== null) add('star-reverse', { closes: x.closes.map((c) => formatUsd(c)).join(', '), star: formatUsd(x.star) })
  add('ref', {
    price: formatUsd(ref.price),
    source: ref.source,
    low: formatUsd(roundDiv(ref.price * (M - big('acceptancePpm', shaping.acceptancePpm)), M)),
    high: formatUsd(roundDiv(ref.price * (M + big('acceptancePpm', shaping.acceptancePpm)), M)),
  })
  if (x.main) add('row-main', { basis: x.main.basis, price: formatUsd(x.main.price), shares: x.main.shares })
  if (x.average) add('row-average', { price: formatUsd(x.average.price), shares: x.average.shares })
  if (x.ladder) {
    add('ladder', {
      rows: x.ladder.rows,
      top: formatUsd(x.ladder.top),
      bottom: formatUsd(x.ladder.bottom),
      floor: formatUsd(roundDiv(ref.price * (M - big('ladderCoverPpm', shaping.ladderCoverPpm)), M)),
    })
  }
  if (x.big) add('big-number', { price: formatUsd(x.big.price), shares: x.big.shares, rows: x.big.rows })
  const quarter = order('quarter')
  if (quarter) add('quarter', { held: m.books.shares, shares: quarter.shares, price: usd(quarter.price) })
  const tp = order('take-profit')
  if (tp) add('take-profit', { avg: formatUsd(m.books.avg), pPpm: shaping.takeProfitPpm, price: usd(tp.price), shares: tp.shares, type: tp.type })
  const rs = order('reverse-sell')
  if (rs) add('reverse-sell', { held: m.books.shares, divisor: cycle.splits / 2, shares: rs.shares, type: rs.type, price: usd(rs.price) })
  for (const code of x.warnings) add('warning', { code })
  return out
}
