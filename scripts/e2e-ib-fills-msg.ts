/**
 * The orders of the fills step (e2e-ib-fills*.ts) and the messages that carry them, worked out from the story's own ledger of fills with the engine's
 * exported maths and the Telegram catalog, as the other IB steps do (`k.normalLines` of e2e-ib-kit.ts is the same formula, as lines), so that a
 * message is compared whole and never against what the server logged.
 */
import { ceilDiv, floorCents, roundDiv } from '../packages/core/src/money'
import type { ISODate } from '../packages/calendar/src/index'
import { formatT, ibBooks, ibBudgetCents, starPpm, starPrice, type IbCycleParams, type IbFill, type IbOrderKind } from '../packages/strategies/src/infinite-buying'
import { t, type MsgKey } from '../packages/telegram/src/i18n'
import { formatPct } from '../packages/telegram/src/ib'
import { bookedLine, filledLine, notFilledLine, orderLine, px, uncertainLine, usd, type OrderWire } from './e2e-ib-assumed-kit'
import { SPLITS, VOLATILITY_PPM } from './e2e-ib-kit'

const wire = (side: 'buy' | 'sell', type: 'loc' | 'limit', kind: IbOrderKind, shares: number, price: bigint): OrderWire =>
  ({ side, type, kind, shares, price: price.toString(), remarks: [] })

/** The one-share ladder row: the day's budget (cents) over the number of shares the rows above it buy, plus one. */
const ladderRow = (budgetCents: number, shares: number): OrderWire => wire('buy', 'loc', 'ladder', 1, floorCents((BigInt(budgetCents) * 100n) / BigInt(shares + 1)))

/** The first buy of a cycle with the pool 2000.00: the day's unit is 100.00, the main row is 10 % over the reference price. */
export function firstBuyOrders(ref: bigint): OrderWire[] {
  const main = roundDiv(ref * 1_100_000n, 100_000_000n) * 100n
  const shares = Number(1_000_000n / main)
  return [wire('buy', 'loc', 'main', shares, main), ladderRow(10_000, shares)]
}

/** The orders of a first-half day of normal mode: main row, average row, ladder row, quarter sell (from four shares) and take-profit. */
export function normalOrders(params: IbCycleParams, fills: readonly IbFill[], day: ISODate): OrderWire[] {
  const b = ibBooks(params, [...fills], [], day)
  const tt = b.t
  const main = starPrice(b.avg, tt, SPLITS, VOLATILITY_PPM) - 100n
  const left = BigInt(SPLITS) * tt.den - tt.num
  const [bn, bd] = left <= tt.den ? [BigInt(b.cashCents) * 100n, 1n] : [BigInt(b.cashCents) * 100n * tt.den, left]
  const n1 = bn / (bd * 2n * main)
  const average = floorCents(b.avg)
  const n2 = bn / (bd * average) - n1
  const held = BigInt(b.shares)
  const quarter = held / 4n
  return [
    wire('buy', 'loc', 'main', Number(n1), main), wire('buy', 'loc', 'average', Number(n2), average), ladderRow(ibBudgetCents(b.cashCents, tt, SPLITS), Number(n1 + n2)),
    ...(quarter >= 1n ? [wire('sell', 'loc', 'quarter', Number(quarter), starPrice(b.avg, tt, SPLITS, VOLATILITY_PPM))] : []),
    wire('sell', 'limit', 'take-profit', Number(held - quarter), ceilDiv(b.avg * 1_150_000n, 100_000_000n) * 100n),
  ]
}

/**
 * The lines an orders message explains for one assumed day: what each order did at the close. `outcomes` maps an order kind to the price it filled
 * at (a bigint), `'uncertain'` or `'booked'`; a kind that is not in it was not filled.
 */
export function dayBlock(date: ISODate, close: string, orders: readonly OrderWire[], outcomes: Record<string, bigint | 'uncertain' | 'booked'>): string[] {
  const lines = [t('ib-assumed-day', 'en', { date, close: px(usd(close)) })]
  let none = 0
  for (const o of orders) {
    const r = outcomes[o.kind]
    if (r === undefined) none++
    else if (r === 'uncertain') lines.push(uncertainLine(o))
    else if (r === 'booked') lines.push(bookedLine(o))
    else lines.push(filledLine(o, r))
  }
  if (none > 0) lines.push(notFilledLine(none))
  return lines
}

export interface MessageSpec {
  date: ISODate; cycle: number; params: IbCycleParams; fills: readonly IbFill[]; last: string; ref: string; orders: readonly OrderWire[]
  /** The message replaces orders sent earlier the same day. */
  replace?: boolean
  /** The assumed days it explains, oldest first, and the line that says how to settle them. */
  blocks?: string[][]
  how?: MsgKey
  /** A day the books cannot carry what its close implies: the one line that says so, then the settle line without the button. */
  flagged?: ISODate
  /** The run the message is about, when it is not the fills step's (IBFV). */
  run?: { name: string; ticker: string }
}

/** One orders message of the story, whole, in the order the renderer writes it: first buy, or first half of normal mode. */
export function ordersMessage(o: MessageSpec): string {
  const b = ibBooks(o.params, [...o.fills], [], o.date)
  const held = b.shares > 0
  const explained = o.flagged !== undefined ? [t('ib-assumed-flag-misfit', 'en', { date: o.flagged }), t('ib-assumed-days-how-nobutton', 'en')]
    : o.blocks !== undefined ? [...o.blocks.flat(), t(o.how ?? 'ib-assumed-days-how', 'en')] : []
  return [
    t('ib-orders-head', 'en', { name: o.run?.name ?? 'E2E IB fills', ticker: o.run?.ticker ?? 'IBFV', date: o.date, cycle: o.cycle }),
    ...(o.replace === true ? ['These replace the orders sent earlier today.'] : []),
    ...explained,
    t('ib-mode', 'en', { mode: t(held ? 'ib-day-first-half' : 'ib-day-first-buy', 'en') }),
    t('ib-t-line', 'en', { t: formatT(b.t), splits: SPLITS }),
    ...(held ? [t('ib-star-normal', 'en', { pct: formatPct(starPpm(b.t, SPLITS, VOLATILITY_PPM)), price: px(starPrice(b.avg, b.t, SPLITS, VOLATILITY_PPM)) })] : []),
    t('ib-last-close', 'en', { price: o.last }),
    t('ib-ref-premarket', 'en', { price: o.ref }),
    held ? t('ib-books', 'en', { cash: px(BigInt(b.cashCents) * 100n), shares: b.shares, avg: px(b.avg) }) : t('ib-books-flat', 'en', { cash: px(BigInt(b.cashCents) * 100n) }),
    ...o.orders.map(orderLine),
  ].join('\n')
}

/** The same message with the line that says it replaces the earlier orders put right after its head (what the morning's message becomes when resent). */
export function asReplacement(text: string): string {
  const [first, ...rest] = text.split('\n')
  return [first, 'These replace the orders sent earlier today.', ...rest].join('\n')
}
