/**
 * Plumbing of the assumed-fills step (e2e-ib-assumed*.ts): a run of its own on ticker IBAQ, the days it lives on, the fake provider's tables
 * and the expected lines of the orders message, built from the Telegram catalog.
 *
 * The prices are chosen so that every assumption is forced. The share price is near $40, so a split of the pool buys two shares and the position
 * never has four or more (a quarter sell needs four) until the step says so. Each table entry says what the day's close and high do to the orders
 * sent that morning.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { feeCents, formatUsd, parseUsd } from '../packages/core/src/money'
import { ibBooks, formatT, type IbCycleParams, type IbFill, type IbOrderKind, type IbOrderType, type IbRemark } from '../packages/strategies/src/infinite-buying'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { makeIbActions } from '../apps/server/src/wire/ib-actions'
import type { E2eCtx } from './e2e-ctx'
import { makeIbKit, type IbKit } from './e2e-ib-kit'
import { noHooks } from '../apps/server/test/no-hooks'

export const AQ = 'IBAQ'
export const AQ_NAME = 'E2E IB assumed'
export const AQ_POOL_CENTS = 200_000
export const AQ_SPLITS = 20
export const AQ_VOLATILITY_PPM = 150_000
/** 0.1 % of every fill, so each assumed fill carries a fee to check. */
export const AQ_COST_PPM = 1_000

const days: ISODate[] = ['2026-12-31']
while (days.length < 21) days.push(nextTradingDay(days.at(-1)!))
/** The day between day 2 and day 3: day 2 is corrected on it after its orders went out, so they stand on books that no longer are. */
export const A2B = days[2]!
/** The n-th trading day of the story: 2026-12-31 is day 1, 2027-01-04 day 2, and from day 3 (2027-01-06) on one place later, for `A2B`, so that the stories after this one keep their dates. */
export const A = (n: number): ISODate => days[n <= 2 ? n - 1 : n]!

export const usd = parseUsd
export const px = (p: bigint): string => '$' + formatUsd(p)
export const feeOf = (price: bigint, shares: number): number => feeCents(price, shares, AQ_COST_PPM)
/** The books of cycle 1 as the story's own ledger holds them. */
export const cycleA: IbCycleParams = { startDate: A(1), poolCents: AQ_POOL_CENTS, surplusCents: 0, splits: AQ_SPLITS, volatilityPpm: AQ_VOLATILITY_PPM, costPpm: AQ_COST_PPM }

// What each day's close and high do to the orders sent that morning (the orders are named by their kind; "buy" rows are LOC buys at their price,
// the take-profit is a limit sell). A buy fills at the close when the close is at or below its price; a limit sell fills at its price when the
// day's high reached it; and the numbers below say which side of each price the close and the high fall.
//   A0  40.00  the close before the story: the reference of day 1 is the pre-market price, 40.00 as well.
//   A1  40.00 / 40.60  first buy, 2 sh at 44.00: it fills at the close. The ladder rows (33.30 and lower) are under the close and do not.
//   A2  40.00 / 40.40  main row (about 45.5) and average row (40.00) fill at the close, the one-share ladder rows below do not; the take-profit
//                      (46.00) needs a high of 46.00 and the high is 40.40: uncertain.
//   A2B 45.30 / 45.50  the orders were fixed on four shares before day 2 was corrected to three: their quarter sell (about 45.04) is under the close.
//   A3  45.30 / 45.50  above the main row (about 45.1) and every buy under it, below the take-profit (about 45.8) in close and in high: nothing
//                      fills, and the take-profit is uncertain. There is no quarter sell: it needs four shares and the position has three.
//   A4  45.00 / 46.00  the main row fills at 45.00. The high reaches the take-profit, which the owner booked himself before the close: it reads
//                      "booked" and is not assumed filled again.
//   A5  44.00 / 44.20  the main row and the average row fill at the close.
//   A6  43.00 / 43.20  the same two rows fill.
//   A7  44.50 / 44.60  the owner typed a sell that day: the day is settled and nothing is assumed for it.
//   A8  42.00 / 42.30  the main row and the average row fill; the take-profit is uncertain.
//   A9  49.50 / 50.00  above the main row: no buy fills. The high reaches the take-profit (about 49.0) of all three shares: the assumed sell-out.
//   A10 40.00 / 40.60  cycle 2, first buy at a pre-market price of 40.00 (a gap down from the last close, so that it buys two shares again): it
//                      fills at the close.
//   A11 45.80 / 46.20  the close is above the main row (about 45.5) and under the take-profit (46.00), the high reaches it: only the take-profit of
//                      the two shares fills, at 46.00.
//   A12 48.00 / 49.00  the close is above every buy row and the high reaches the take-profit of the one share held (46.00): a second assumed
//                      sell-out, which the web settles.
//   A13 47.00 / 47.50  cycle 3, first buy at a pre-market price of 48.00 (the close before): the main row and the ladder rows above the close fill at the close.
export const CLOSES: Record<string, string> = {
  [prevTradingDay(A(1))]: '40.00', [A(1)]: '40.00', [A(2)]: '40.00', [A2B]: '45.30', [A(3)]: '45.30', [A(4)]: '45.00', [A(5)]: '44.00', [A(6)]: '43.00',
  [A(7)]: '44.50', [A(8)]: '42.00', [A(9)]: '49.50', [A(10)]: '40.00', [A(11)]: '45.80', [A(12)]: '48.00', [A(13)]: '47.00',
}
export const HIGHS: Record<string, string> = {
  [A(1)]: '40.60', [A(2)]: '40.40', [A2B]: '45.50', [A(3)]: '45.50', [A(4)]: '46.00', [A(5)]: '44.20', [A(6)]: '43.20', [A(7)]: '44.60', [A(8)]: '42.30', [A(9)]: '50.00', [A(10)]: '40.60', [A(11)]: '46.20', [A(12)]: '49.00', [A(13)]: '47.50',
}

/** The kit of the story: ticker IBAQ and its own fake provider; every morning's pre-market price is the day before's close, but on day 10. */
export function makeAssumedKit(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): IbKit {
  const closes = CLOSES
  const pre = { ...Object.fromEntries(Object.keys(closes).map((d) => [nextTradingDay(d), closes[d]!])), [A(10)]: '40.00' }
  return makeIbKit(c, dayDeps, http, sent, { ticker: AQ, name: AQ_NAME, closes, highs: HIGHS, pre })
}

// ---- the story's own ledger: every fill that counts, booked or assumed, with the ids that order them -----------------------------------
let fillSeq = 0
export const fill = (side: 'buy' | 'sell', shares: number, price: string, filledOn: ISODate): IbFill =>
  ({ id: ++fillSeq, side, shares, price: usd(price), feeCents: feeOf(usd(price), shares), filledOn })
/** The books of cycle 1 from the fills given: every fill counts, whatever its date. */
export const booksOf = (fills: readonly IbFill[]) => {
  const b = ibBooks(cycleA, fills, [])
  return { ...b, t: formatT(b.t) }
}

// ---- the lines of an orders message, from the catalog -----------------------------------------------------------------------------------
export interface OrderWire { side: 'buy' | 'sell'; type: IbOrderType; kind: IbOrderKind; price: string | null; shares: number; remarks: IbRemark[] }
const kindWord = (kind: IbOrderKind): string => t(`ib-kind-${kind}`, 'en')
const sideWord = (side: 'buy' | 'sell'): string => t(`ib-side-${side}`, 'en')
const typeWord = (type: IbOrderType): string => t(`ib-type-${type}`, 'en')

/** An order line as the message words it. */
export function orderLine(o: OrderWire): string {
  const remarks = o.remarks.length ? t('ib-order-remarks', 'en', { list: o.remarks.map((r) => t(`ib-remark-${r}`, 'en')).join('; ') }) : ''
  const params = { side: sideWord(o.side), shares: o.shares, type: typeWord(o.type), kind: kindWord(o.kind), remarks }
  return o.price === null ? t('ib-order-line-market', 'en', params) : t('ib-order-line', 'en', { ...params, price: px(BigInt(o.price)) })
}

/** The line of an assumed fill: the order it answers and the price it fills at. */
export function filledLine(o: OrderWire, fillPrice: bigint): string {
  const p = { side: sideWord(o.side), type: typeWord(o.type), shares: o.shares, kind: kindWord(o.kind), fillPrice: px(fillPrice) }
  return o.price === null ? t('ib-assumed-filled-market', 'en', p) : t('ib-assumed-filled', 'en', { ...p, price: px(BigInt(o.price)) })
}

/** The line of a take-profit that no stored price of the day reached: "uncertain". */
export function uncertainLine(o: OrderWire): string {
  return t('ib-assumed-uncertain', 'en', { side: sideWord(o.side), type: typeWord(o.type), shares: o.shares, price: px(BigInt(o.price!)), kind: kindWord(o.kind) })
}

export const notFilledLine = (n: number): string => (n === 1 ? t('ib-assumed-not-filled-one', 'en') : t('ib-assumed-not-filled', 'en', { n }))
export const bookedLine = (o: OrderWire): string => t('ib-assumed-booked', 'en', { kind: kindWord(o.kind) })

/** The order lines of an orders message: the lines that start with a side word. The lines of an assumed day are indented and start with another word. */
export const orderLinesIn = (text: string): string[] => text.split('\n').filter((l) => l.startsWith(sideWord('buy') + ' ') || l.startsWith(sideWord('sell') + ' '))

/** True when the lines stand one after the other, in order, inside the message. */
export function hasBlock(text: string, lines: readonly string[]): boolean {
  return text.includes(lines.join('\n'))
}

/** Runs the 04:30 job of `day` (or its last pass at 07:00) and returns its counts and the new messages about the ticker. */
export async function morning(k: IbKit, day: ISODate, last = false, at = last ? '07:00' : '04:30') {
  k.clock(day, at)
  const before = k.texts().length
  const counts: any = await k.job(day, last)
  return { counts, msgs: k.texts().slice(before) }
}

/** Runs the evening job of `day`, checks that it stored the day's close, and leaves the clock at 17:05 that day. */
export async function evening(k: IbKit, day: ISODate): Promise<void> {
  const res: any = await k.evening(day)
  k.clock(day, '17:05')
  k.c.ok(res.stored === 1 && res.behind === 0, `the evening job of ${day} stored the close of ${AQ}: ${JSON.stringify(res)}`)
}

/** Every button press of the story goes through the bot's action handler; the replies and anything it sends are collected. */
export function pressButton(k: IbKit) {
  const sends: { chat: string; text: string; extra?: Record<string, unknown> }[] = []
  const actions = makeIbActions({
    repos: k.repos, allowedChatIds: ['chat-1'], send: async (chat, text, extra) => { sends.push({ chat, text, extra }) }, lang: 'en', today: k.today, now: k.now, splitHooks: noHooks,
  })
  return { sends, press: (chat: string, data: string) => actions.onIbAction(chat, data) }
}


// ---- reading the run ------------------------------------------------------------------------------------------------------------------
export type Ledger = ReturnType<typeof fill>[]
/** The day's stored parts, whole. */
export const partsOf = (k: Pick<IbKit, 'repos' | 'state'>, day: string) => k.repos.ibDayPlanRepo.full(k.state.id, day)
/** The orders fixed for `day`: the union of its stored parts, the close orders and then the limit take-profit; none with no part. */
export async function sentOf(k: IbKit, day: string): Promise<OrderWire[]> {
  const parts = await partsOf(k, day)
  const of = (name: 'close' | 'limit'): OrderWire[] => JSON.parse(parts.find((p) => p.part === name)?.ordersJson ?? '[]')
  return [...of('close'), ...of('limit')]
}
export const rowOf = (day: any, kind: string) => day.rows.find((r: any) => r.kind === kind)
export const logOf = async (k: IbKit, day: string, kind: string) => (await k.log()).filter((e) => e.tradeDate === day && e.kind === kind)
export const filledKinds = (day: any): string[] => day.rows.filter((r: any) => r.outcome === 'filled').map((r: any) => r.kind)

/** The figures of the run page against the ledger: shares, average price, cash and T of the books, and the shares of the plan. */
export async function figures(k: IbKit, label: string, ledger: Ledger, planFills = ledger): Promise<any> {
  const d = await k.detail()
  const b = booksOf(ledger)
  const p = booksOf(planFills)
  k.c.ok(d.books.shares === b.shares && d.books.avg === (b.shares > 0 ? b.avg.toString() : null) && d.books.cashCents === b.cashCents && d.plan.shares === p.shares && d.plan.t === p.t,
    `${label}: the run page holds ${b.shares} sh, cash ${b.cashCents}c, and plans on ${p.shares} sh at T ${p.t}`)
  return d
}

