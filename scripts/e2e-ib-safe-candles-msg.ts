/**
 * The orders and messages of the IBSC story (e2e-ib-safe-candles*.ts), worked out from the story's own ledger of assumed fills with the engine's
 * exported maths (`normalOrders` and `ordersMessage` of e2e-ib-fills-msg.ts, `ibBooks`, `ibBudgetCents`) and the Telegram catalog, so that every
 * orders message is compared whole. The ladder is the one rule those helpers do not write: one-share rows, the day's budget over the shares the rows
 * above buy plus one, plus two, ..., while the price stays at or above the reference price less the default `ladderCoverPpm`, at most `ladderMaxRows` rows, as the engine does.
 */
import { floorCents } from '../packages/core/src/money'
import { defaultIbSettings, ibBooks, ibBudgetCents, type IbCycleParams, type IbFill } from '../packages/strategies/src/infinite-buying'
import { t } from '../packages/telegram/src/i18n'
import type { ISODate } from '../packages/calendar/src/index'
import { filledLine, notFilledLine, uncertainLine, type OrderWire } from './e2e-ib-assumed-kit'
import { firstBuyOrders, normalOrders } from './e2e-ib-fills-msg'
import { px, SPLITS, usd, VOLATILITY_PPM } from './e2e-ib-kit'
import { MON, SC, SC_NAME, TUE } from './e2e-ib-safe-candles-kit'

export const REF = usd('9.10')
export const CLOSE = usd('9.00')
/** The story's cycle: it starts on Monday. */
export const cycle: IbCycleParams = { startDate: MON, poolCents: 200_000, surplusCents: 0, splits: SPLITS, volatilityPpm: VOLATILITY_PPM, costPpm: 0 }
/** Tuesday's take-profit: 15 % over the average 9.00 for the 11 shares less the quarter. */
export const TUE_TP = { price: usd('10.35'), shares: 9 }

const fill = (id: number, side: 'buy' | 'sell', shares: number, price: bigint, filledOn: ISODate, place: IbFill['place']): IbFill => ({ id, side, shares, price, feeCents: 0, filledOn, place })
/** The fills Monday's buys make at the close 9.00: the main row (9 sh) and the two ladder rows at or above it (10.00 and 9.09). */
export const mondayFills: IbFill[] = [fill(1, 'buy', 9, CLOSE, MON, 'close'), fill(2, 'buy', 1, CLOSE, MON, 'close'), fill(3, 'buy', 1, CLOSE, MON, 'close')]
/** Tuesday's buys at the close (the main row 4 sh and the average row 7 sh) and, once the candle shows it, the take-profit before the close. */
export const tuesdayBuys: IbFill[] = [fill(4, 'buy', 4, CLOSE, TUE, 'close'), fill(5, 'buy', 7, CLOSE, TUE, 'close')]
export const tuesdaySale: IbFill = fill(6, 'sell', TUE_TP.shares, TUE_TP.price, TUE, 'before-close')

/** The one-share ladder rows from the divisor `from` on, for a reference price. */
export function ladderRows(budgetCents: number, from: number, ref: bigint): OrderWire[] {
  const { ladderCoverPpm, ladderMaxRows } = defaultIbSettings(SC, cycle.poolCents)
  const rows: OrderWire[] = []
  for (let n = from; rows.length < ladderMaxRows; n++) {
    const price = floorCents((BigInt(budgetCents) * 100n) / BigInt(n))
    if (price <= 0n || price * 1_000_000n < ref * BigInt(1_000_000 - ladderCoverPpm)) break
    rows.push({ side: 'buy', type: 'loc', kind: 'ladder', shares: 1, price: price.toString(), remarks: [] })
  }
  return rows
}

/** Monday's orders at the reference price 9.10: the main row (9 sh at 10.01) and six ladder rows from 100.00 / 10. */
export const mondayOrders: OrderWire[] = [firstBuyOrders(REF)[0]!, ...ladderRows(10_000, 10, REF)]

/** The orders of a first-half day of normal mode with the engine's one ladder row replaced by the ladder the cover rule gives. */
export function ordersOf(fills: readonly IbFill[], day: ISODate): OrderWire[] {
  const orders = normalOrders(cycle, fills, day)
  const at = orders.findIndex((o) => o.kind === 'ladder')
  const books = ibBooks(cycle, [...fills], [], day)
  const above = orders.filter((o) => o.kind === 'main' || o.kind === 'average').reduce((n, o) => n + o.shares, 0)
  return [...orders.slice(0, at), ...ladderRows(ibBudgetCents(books.cashCents, books.t, SPLITS), above + 1, REF), ...orders.slice(at + 1)]
}

const dayLine = (date: ISODate): string => t('ib-assumed-day', 'en', { date, close: px(CLOSE) })
/** The lines that explain Monday: the three buys at or above the close filled at it, the other four orders not. */
export const mondayBlock = (): string[] => [dayLine(MON), ...mondayOrders.slice(0, 3).map((o) => filledLine(o, CLOSE)), notFilledLine(4)]

/** The line of a take-profit seen in the 05:00 pre-market candle (`ib-assumed-filled-seen`). */
const seenLine = (o: OrderWire): string =>
  t('ib-assumed-filled-seen', 'en', { side: t('ib-side-sell', 'en'), type: t('ib-type-limit', 'en'), shares: o.shares, price: px(BigInt(o.price!)), kind: t('ib-kind-take-profit', 'en'), time: '05:00', session: t('ib-session-pre', 'en') })

/**
 * The lines that explain Tuesday: the main and average rows filled at the close, the take-profit seen in the 05:00 candle (`seen`) or uncertain, and
 * the five other orders not filled.
 */
export function tuesdayBlock(seen: boolean): string[] {
  const sent = ordersOf(mondayFills, TUE)
  const tp = sent.find((o) => o.kind === 'take-profit')!
  const lines = [dayLine(TUE), ...sent.filter((o) => o.kind === 'main' || o.kind === 'average').map((o) => filledLine(o, CLOSE)), seen ? seenLine(tp) : uncertainLine(tp), notFilledLine(sent.length - 3)]
  return lines
}

export const named = { name: SC_NAME, ticker: SC }
