/**
 * What the Infinite Buying e2e steps share about a day whose orders are final: the stored parts as text (to show that nothing touched them),
 * the cancel mark, and the plain notice and the cancel message word for word, built from the Telegram catalog.
 */
import type { ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { orderLine, orderLinesIn, partsOf, sentOf, type OrderWire } from './e2e-ib-assumed-kit'
import type { IbKit } from './e2e-ib-kit'

/** Every stored part of the day, whole (orders, state, price, `fixedAt`), as one text. */
export const partsText = async (k: Pick<IbKit, 'repos' | 'state'>, day: ISODate): Promise<string> => JSON.stringify(await partsOf(k, day), (_key, v) => (typeof v === 'bigint' ? v.toString() : v))

export const markOf = (k: IbKit, day: ISODate) => k.repos.ibDayCancelRepo.get(k.state.id, day)

/** The kinds of the day's log rows, sorted by name. */
export const kindsOf = async (k: IbKit, day: ISODate): Promise<string> => (await k.log()).filter((e) => e.tradeDate === day).map((e) => e.kind).sort().join()

/** Orders as the message words them, one line each: what two lists of orders are compared by. */
export const linesText = (orders: readonly OrderWire[]): string => orders.map(orderLine).join('\n')

/** The plain notice of the day: the orders sent no longer match the books. */
export const booksChanged = (k: Pick<IbKit, 'name' | 'ticker'>, day: ISODate): string => t('ib-books-changed', 'en', { name: k.name, ticker: k.ticker, date: day })

/** The cancel message of the day, listing `orders` (the ones sent). */
export function cancelText(k: IbKit, day: ISODate, orders: readonly OrderWire[], by: { cause: 'split'; splitOn: ISODate } | { cause: 'pause' }): string {
  const v = { name: k.name, ticker: k.ticker, date: day }
  const head = by.cause === 'split' ? t('ib-day-cancelled-split', 'en', { ...v, splitOn: by.splitOn }) : t('ib-day-cancelled-pause', 'en', v)
  return [head, ...orders.map(orderLine), t('ib-day-cancelled-filled', 'en'), t(by.cause === 'split' ? 'ib-day-cancelled-end' : 'ib-day-cancelled-end-pause', 'en')].join('\n')
}

/**
 * The orders of `day` as a morning sends them: fixed in two parts, the run page's plan, the only order lines of `message`, and apart from the
 * ladder rows exactly `lines` (`linesOn` of the books).
 */
export async function checkOrders(k: IbKit, day: ISODate, message: string, lines: readonly string[]): Promise<void> {
  const parts = (await partsOf(k, day)).map((p) => p.part).sort().join()
  const orders = await sentOf(k, day)
  const plan = (await k.detail()).plan
  k.c.ok(parts === 'close,limit' && orders.filter((o) => o.kind !== 'ladder').map(orderLine).join('\n') === lines.join('\n') && JSON.stringify(orders) === JSON.stringify(plan.orders)
    && orderLinesIn(message).join('\n') === orders.map(orderLine).join('\n'), `the orders of ${day} are fixed and sent on the books: ${lines.join(' | ')} (got ${orders.map(orderLine).join(' | ')})`)
}

/**
 * A cancelled day's void orders never reach the books: its stored close is one the void main row fills at, yet no fill of the day is assumed or
 * booked and the run page holds the shares and cash of the books without it. `takeProfit` says what the void limit part could do: `reached`, it
 * was placed and the day's stored high is at or above its price, so only the cancel keeps it out; `above-range`, it was never placed.
 */
export async function checkVoidDay(k: IbKit, day: ISODate, books: { shares: number; cashCents: number }, takeProfit: 'reached' | 'above-range'): Promise<void> {
  const orders = await sentOf(k, day)
  const main = orders.find((o) => o.kind === 'main')
  const limit = orders.find((o) => o.kind === 'take-profit')!
  const stored = (await k.repos.priceHistoryRepo.listForTicker(k.ticker)).find((r) => r.tradeDate === day)
  const could = takeProfit === 'reached'
    ? limit.type === 'limit' && !limit.remarks.includes('above-range') && (stored?.high ?? 0n) >= BigInt(limit.price!)
    : limit.remarks.includes('above-range')
  const d = await k.detail()
  const fills = (await k.get(`/ib/runs/${k.state.id}/fills`)) as any[]
  k.c.ok(main?.side === 'buy' && stored !== undefined && stored.close <= BigInt(main.price!) && could && d.books.shares === books.shares && d.books.cashCents === books.cashCents
    && !d.plan.assumedDays.some((x: any) => x.date === day) && d.pendingCount === 0 && !fills.some((f) => f.filledOn === day),
  `${day} was cancelled: its close would have filled the void main row${takeProfit === 'reached' ? ' and its high the void take-profit' : ' (its take-profit was never placed)'}, and nothing of it is assumed or booked: ${d.books.shares} sh, cash ${d.books.cashCents}c, as without the day`)
}
