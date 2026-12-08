/**
 * A sell-out over assumed buys asks once (G8, the one-step end): one run on a ticker of its own (IBOS: 20 splits, pool 2000.00, cost 0) over five trading
 * days after the undelivered-message step's day, through the real HTTP app and the real 04:30 job. The prices are the fills step's: the share price is
 * near $40, so every assumption is forced. Every orders message of the story is compared whole against a message built from the story's own ledger.
 *   day 1  the first buy is sent; 2 sh are typed at 40.00
 *   day 2  the orders on the 2 sh go out; the close 40.00 fills the main row and the average row as assumed (no settle)
 *   day 3  the message explains day 2 as assumed; the close 38.00 fills the same two rows
 *   day 4  the message explains days 2 and 3; at 10:00 a typed sell of every share the books hold with those assumed buys is 409 `ib-cycle-ends` whose
 *          `book` lists both days (nothing written), and with the 409's token it is 201: both days are booked as assumed, marked, the end is a `close` record
 *   day 5  the job opens cycle 2 on those books
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import type { IbCycleParams } from '../packages/strategies/src/infinite-buying'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { filledKinds, logOf, morning, usd } from './e2e-ib-assumed-kit'
import { call, fillsOf, marksOf } from './e2e-ib-capture-kit'
import { DAY as DELIVERY_DAY } from './e2e-ib-delivery'
import { heldOf, lf, mark, NOTHING, reserveOf, wireFill } from './e2e-ib-fills-kit'
import { dayBlock, firstBuyOrders, normalOrders, ordersMessage } from './e2e-ib-fills-msg'
import { cycle1 as ibtqCycle1, makeIbKit, SPLITS, VOLATILITY_PPM, type IbKit } from './e2e-ib-kit'
import { closeOthers } from './e2e-split-calendar-ib'

const OS = 'IBOS'
const NAME = 'E2E IB one step'
const run = { name: NAME, ticker: OS }
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const TOKEN = /^[0-9a-f]{12}$/
const POOL_CENTS = 200_000n

const days: ISODate[] = [nextTradingDay(DELIVERY_DAY)]
while (days.length < 5) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 5), from the one after the undelivered-message step's day; the story's last day is `S(5)`. */
export const S = (n: number): ISODate => days[n - 1]!

const CLOSES: Record<string, string> = { [prevTradingDay(S(1))]: '40.00', [S(1)]: '40.00', [S(2)]: '40.00', [S(3)]: '38.00', [S(4)]: '38.00' }
const HIGHS: Record<string, string> = { [S(1)]: '40.60', [S(2)]: '40.40', [S(3)]: '38.40', [S(4)]: '38.40' }
const cycle1: IbCycleParams = { ...ibtqCycle1, startDate: S(1) }

/** Runs the evening job of `day`, checks that it stored the close of IBOS, and leaves the clock at 17:05 that day. */
async function eve(k: IbKit, day: ISODate): Promise<void> {
  const res: any = await k.evening(day)
  k.clock(day, '17:05')
  k.c.ok(res.stored === 1 && res.behind === 0, `the evening job of ${day} stored the close of ${OS}: ${JSON.stringify(res)}`)
}

export async function checkOneStepEnd(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const pre = Object.fromEntries(Object.keys(CLOSES).map((d) => [nextTradingDay(d), CLOSES[d]!]))
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: OS, name: NAME, closes: CLOSES, highs: HIGHS, pre, splits: {} })
  k.install()
  try {
    k.clock(S(1), '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name: NAME, ticker: OS, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, `POST /api/ib/runs ${OS} (20 splits, pool 2000.00, cost 0) -> 201`)
    k.state.id = ((await jsonOf(created)) as { id: number }).id
    const ledger = k.ledger.fills

    // ---- day 1: the first buy is sent and 2 sh are typed at 40.00
    const day1 = await morning(k, S(1))
    c.ok(day1.counts.sent === 1 && same(day1.msgs, [ordersMessage({ run, date: S(1), cycle: 1, params: cycle1, fills: ledger, last: '$40.00', ref: '$40.00', orders: firstBuyOrders(usd('40.00')) })]),
      `day 1: the first buy is sent, one message, whole: ${JSON.stringify(day1.counts)}`)
    k.clock(S(1), '10:00')
    const typed = await call(k, 'POST', '/fills', { side: 'buy', shares: 2, price: '40.00', filledOn: S(1) })
    lf(k, 'buy', 2, '40.00', S(1))
    c.ok(typed.status === 201, 'a typed buy of 2 sh at 40.00 dated day 1 -> 201')
    await eve(k, S(1))

    // ---- day 2: the orders on the 2 sh; the close 40.00 fills the main row and the average row as assumed
    const day2 = await morning(k, S(2))
    const plan2 = normalOrders(cycle1, ledger, S(2))
    c.ok(day2.counts.sent === 1 && same(day2.msgs, [ordersMessage({ run, date: S(2), cycle: 1, params: cycle1, fills: ledger, last: '$40.00', ref: '$40.00', orders: plan2 })]),
      'day 2: one message, whole: the orders on the 2 typed shares (day 1 was booked by the owner, so nothing is explained)')
    await eve(k, S(2))
    const [main2, average2] = plan2 as [typeof plan2[0], typeof plan2[0]]
    lf(k, 'buy', main2.shares, '40.00', S(2))
    lf(k, 'buy', average2.shares, '40.00', S(2))

    // ---- day 3: day 2 is explained as assumed; the close 38.00 fills the same two rows
    const block2 = dayBlock(S(2), '40.00', plan2, { main: usd('40.00'), average: usd('40.00'), 'take-profit': 'uncertain' })
    const day3 = await morning(k, S(3))
    const plan3 = normalOrders(cycle1, ledger, S(3))
    c.ok(day3.counts.sent === 1 && same(day3.msgs, [ordersMessage({ run, date: S(3), cycle: 1, params: cycle1, fills: ledger, last: '$40.00', ref: '$40.00', blocks: [block2], orders: plan3 })]),
      'day 3: one message, whole: day 2 explained as assumed (the main row and the average row filled at 40.00, the take-profit uncertain)')
    await eve(k, S(3))
    const [main3, average3] = plan3 as [typeof plan3[0], typeof plan3[0]]
    lf(k, 'buy', main3.shares, '38.00', S(3))
    lf(k, 'buy', average3.shares, '38.00', S(3))

    // ---- day 4: both days are open assumed days, all of them buys
    const close = usd('38.00')
    const block3 = dayBlock(S(3), '38.00', plan3, { main: close, average: close, 'take-profit': 'uncertain' })
    const day4 = await morning(k, S(4))
    k.clock(S(4), '10:00')
    c.ok(day4.counts.sent === 1 && same(day4.msgs, [ordersMessage({ run, date: S(4), cycle: 1, params: cycle1, fills: ledger, last: '$38.00', ref: '$38.00', blocks: [block2, block3], orders: normalOrders(cycle1, ledger, S(4)) })]),
      'day 4: one message, whole: days 2 and 3 explained as assumed')
    const open = await k.detail()
    const shares = heldOf(ledger)
    c.ok(open.pendingCount === 2 && open.books.shares === shares && filledKinds(open.plan.assumedDays.find((d: any) => d.date === S(2))).join() === 'main,average'
      && filledKinds(open.plan.assumedDays.find((d: any) => d.date === S(3))).join() === 'main,average' && (await fillsOf(k)).length === 1 && (await marksOf(k)).length === 0,
    `days 2 and 3 are open assumed days of buys only: the books count ${shares} sh, one typed fill is stored, no day is marked`)

    // ---- a typed sell of every share the books hold: it needs the shares of the assumed buys, so it asks for the end once and books them
    const buy = (o: typeof main2, price: bigint) => ({ side: 'buy', kind: o.kind, shares: o.shares, price: price.toString() })
    const book = [
      { date: S(2), fills: [buy(main2, usd('40.00')), buy(average2, usd('40.00'))] },
      { date: S(3), fills: [buy(main3, close), buy(average3, close)] },
    ]
    const sale = { side: 'sell', shares, price: '44.00', filledOn: S(4) }
    const fillsBefore = (await fillsOf(k)).length
    const marksBefore = await marksOf(k)
    const sentAsk = mark(k)
    const asked = await call(k, 'POST', '/fills', sale)
    const askedBody = await jsonOf(asked)
    c.ok(asked.status === 409 && TOKEN.test(askedBody.token) && same(askedBody, { error: 'ib-cycle-ends', endsOn: S(5), seq: 1, book, token: askedBody.token, leaves: [] })
      && (await fillsOf(k)).length === fillsBefore && same(await marksOf(k), marksBefore) && ((await k.get(`/ib/runs/${k.state.id}/cycles`)) as any[]).length === 1 && same(sentAsk(), NOTHING),
    `a typed sell of all ${shares} sh dated ${S(4)} -> 409 ib-cycle-ends (not ib-settle-first): it ends cycle 1 on ${S(5)} and books days 2 and 3 with their assumed buys; nothing is written or sent`)

    const sentAccept = mark(k)
    const accepted = await call(k, 'POST', '/fills', { ...sale, acceptCycleEnd: askedBody.token })
    const acceptedBody = await jsonOf(accepted)
    const sell = lf(k, 'sell', shares, '44.00', S(4))
    const fills = await fillsOf(k)
    const assumed = fills.filter((f) => f.source === 'assumed' && (f.filledOn === S(2) || f.filledOn === S(3))).reverse().map(wireFill)
    const marks = await marksOf(k)
    const last = (await k.detail()).lastSettle
    const stored = fills.find((f) => f.id === acceptedBody.id)
    c.ok(accepted.status === 201 && Object.keys(acceptedBody).join() === 'id' && same(sentAccept(), NOTHING) && fills.length === fillsBefore + 1 + assumed.length
      && same(assumed, book.flatMap((d) => d.fills.map((f) => ({ side: f.side, kind: f.kind, shares: f.shares, price: f.price }))))
      && marks.includes(`${S(2)} assumed`) && marks.includes(`${S(3)} assumed`) && stored?.source === 'manual' && stored.side === 'sell' && stored.shares === sell.shares
      && last.how === 'close' && last.undoable === false && last.blockedBy === 'ended-cycle',
    `the same request with the 409's token -> 201, nothing sent: the sell-out and both days are booked (the days' fills with source assumed, both days marked), and the end is a record that cannot be undone: ${JSON.stringify(last)}`)

    // ---- day 5: the job opens cycle 2 on those books: the pool is capped at 2000.00 and the rest of the reserve is surplus
    await eve(k, S(4))
    const reserve = reserveOf(POOL_CENTS, ledger)
    const pool2 = reserve < POOL_CENTS ? reserve : POOL_CENTS
    const cycle2: IbCycleParams = { startDate: S(5), poolCents: Number(pool2), surplusCents: Number(reserve - pool2), splits: SPLITS, volatilityPpm: VOLATILITY_PPM, costPpm: 0 }
    const day5 = await morning(k, S(5))
    const cycles = (await k.get(`/ib/runs/${k.state.id}/cycles`)) as any[]
    const fresh = await k.detail()
    const row5 = (await logOf(k, S(5), 'morning'))[0]
    c.ok(day5.counts.sent === 1 && same(day5.msgs, [ordersMessage({ run, date: S(5), cycle: 2, params: cycle2, fills: [], last: '$38.00', ref: '$38.00', orders: firstBuyOrders(usd('38.00')) })])
      && same(row5.orders, fresh.plan.orders) && fresh.cycle.seq === 2
      && cycles.length === 2 && cycles[0].seq === 2 && cycles[0].startDate === S(5) && BigInt(cycles[0].poolCents) === pool2 && BigInt(cycles[0].surplusCents) === reserve - pool2
      && cycles[1].seq === 1 && cycles[1].ended === true && cycles[1].endDate === S(4),
    `day 5: the job opens cycle 2 on the booked books (pool ${pool2}c, surplus ${reserve - pool2}c) and sends its first buy, one message, whole: 2 sh at 41.80`)
    c.ok((await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })).status === 200, `the run of ${OS} is closed`)
  } finally {
    k.restore()
  }
}
