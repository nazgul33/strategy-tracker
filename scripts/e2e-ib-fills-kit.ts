/**
 * Plumbing of the G5 fills step (e2e-ib-fills*.ts): a run of its own on ticker IBFV (20 splits, pool 2000.00, cost 0), the days it lives on and the
 * fake provider's tables. The share price is near $40, so the position stays small (a split of the pool buys two shares) and every assumption is
 * forced. What each day's close and high do to the orders sent that morning (the buys are LOC buys at their price, the take-profit is a limit sell):
 *   F1  40.00 / 40.60  first buy, 2 sh at 44.00: it fills at the close.
 *   F2  40.00 / 40.40  the main row and the average row (40.00) fill at the close; the take-profit (46.00) is over the high: uncertain.
 *   F3  38.00 / 38.40  the main row and the average row fill at the close.
 *   F4  33.00 / 50.00  the take-profit's price is reached (an assumed sell, before the close) and the main, average and ladder rows fill at the
 *                      close. The take-profit sells 5 sh: the day's orders were stored before the owner booked his 1 sh for day 3. With day 3's two
 *                      buys and this day's three, the two days' assumed fills net to nothing.
 *   F5  38.00 / 38.40  the day of the typed sell-out (its close is never stored before the sell).
 *   F6  40.00 / 40.60  cycle 2, first buy at the pre-market price 38.00 (the last close): 2 sh at 41.80, they fill at the close.
 *   F7  45.80 / 46.20  over the main row (about 45.5), under the take-profit (46.00), whose price the high reaches: an assumed sell of both shares.
 *   F8  40.00 / 40.40  the day of the second typed sell-out.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import type { IbCycleParams, IbFill, IbDayPlace } from '../packages/strategies/src/infinite-buying'
import type { E2eCtx } from './e2e-ctx'
import { usd } from './e2e-ib-assumed-kit'
import { cycle1 as firstStoryCycle1, makeIbKit, type IbKit } from './e2e-ib-kit'
import { PRICE_DAY } from './e2e-ib-price'

export const FV = 'IBFV'
export const FV_NAME = 'E2E IB fills'

const days: ISODate[] = [nextTradingDay(PRICE_DAY(3))]
while (days.length < 9) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 8; day 9 is only the morning cycle 2's end falls on), from the one after the price step's last. */
export const F = (n: number): ISODate => days[n - 1]!

const CLOSES: Record<string, string> = {
  [prevTradingDay(F(1))]: '40.00', [F(1)]: '40.00', [F(2)]: '40.00', [F(3)]: '38.00', [F(4)]: '33.00', [F(5)]: '38.00', [F(6)]: '40.00', [F(7)]: '45.80', [F(8)]: '40.00',
}
const HIGHS: Record<string, string> = {
  [F(1)]: '40.60', [F(2)]: '40.40', [F(3)]: '38.40', [F(4)]: '50.00', [F(5)]: '38.40', [F(6)]: '40.60', [F(7)]: '46.20', [F(8)]: '40.40',
}

/** Cycle 1 of this story's run: the first story's parameters (pool, splits, volatility, cost) from the story's own first day. */
export const cycle1: IbCycleParams = { ...firstStoryCycle1, startDate: F(1) }

/** The kit of the story: ticker IBFV and its own fake provider; every morning's pre-market price is the day before's close. */
export function makeFillsKit(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): IbKit {
  const pre = Object.fromEntries(Object.keys(CLOSES).map((d) => [nextTradingDay(d), CLOSES[d]!]))
  return makeIbKit(c, dayDeps, http, sent, { ticker: FV, name: FV_NAME, closes: CLOSES, highs: HIGHS, pre, splits: {} })
}

/** Runs the evening job of `day`, checks that it stored the close of IBFV, and leaves the clock at 17:05 that day. */
export async function eve(k: IbKit, day: ISODate): Promise<void> {
  const res: any = await k.evening(day)
  k.clock(day, '17:05')
  k.c.ok(res.stored === 1 && res.behind === 0, `the evening job of ${day} stored the close of ${FV}: ${JSON.stringify(res)}`)
}

/** What a fill is in a wire answer: side, order kind, shares and price. */
export const wireFill = (f: any) => ({ side: f.side, kind: f.orderKind, shares: f.shares, price: String(f.price) })

/** The messages sent since the call, the web routes' and the job's apart. */
export function mark(k: IbKit) {
  const web = k.httpSent.length
  const job = k.texts().length
  return () => ({ web: k.httpSent.slice(web), job: k.texts().slice(job) })
}
export const NOTHING = { web: [] as string[], job: [] as string[] }

// ---- the story's own ledger: every fill that counts, booked or assumed, with the place the books apply it in --------------------------------------
let fillSeq = 0
/** Adds a fill to a ledger (the cycle 1 ledger of the kit unless `into` is given) and answers it. A fee is never charged: the run's cost is 0. */
export function lf(k: IbKit, side: 'buy' | 'sell', shares: number, price: string, filledOn: ISODate, place?: IbDayPlace, into: IbFill[] = k.ledger.fills): IbFill {
  const f: IbFill = { id: ++fillSeq, side, shares, price: usd(price), feeCents: 0, filledOn, ...(place === undefined ? {} : { place }) }
  into.push(f)
  return f
}
/** The shares the fills hold and the cash they leave out of the pool, in whole cents (bigint: prices are whole cents). */
export const heldOf = (fills: readonly IbFill[]): number => fills.reduce((n, f) => n + (f.side === 'buy' ? f.shares : -f.shares), 0)
export const reserveOf = (poolCents: bigint, fills: readonly IbFill[]): bigint =>
  fills.reduce((cash, f) => cash + (f.side === 'sell' ? 1n : -1n) * ((f.price * BigInt(f.shares)) / 100n), poolCents)
