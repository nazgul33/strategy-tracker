/**
 * A closed run is a record (G10): two runs on a ticker of its own (IBCL: 20 splits, pool 2000.00, cost 0), the first one paused, answered for a split
 * the other entered, and closed, over the six trading days after the fraction-cash step's last, through the real HTTP app, the real 04:30 job and the
 * real split recorder. The closes as traded: 10.00 (day 1), 9.80 (day 1b), 9.80, 9.60, then 4.70 and 4.10 (the provider's 2-for-1 split is dated
 * day 4, and from that morning on it answers every earlier close halved). The pre-market price of a day with a morning is the close before it (10.00,
 * 10.00, 9.80, 9.60). The second run stays active all story.
 *   day 1  both runs are created and get their first buy; 10 sh are typed on the first run at 10.00
 *   day 1b both runs get orders; the first run is paused at 10:00, which cancels its day, and resumed: nothing more is sent for it, and the close and
 *          the high (11.60), which would fill its void orders, book and assume nothing
 *   day 2  both runs get orders; the close fills the first run's main row and average row as assumed; it is paused at 17:05, which cancels nothing
 *   day 3  the job sends the first run one line, `ib-paused-day-one` (a `paused` row, nothing on the retry pass; /status lists it); at 09:00 the second
 *          run enters an owner's 3-for-2 split dated day 3, which the first run assumes; at 09:30 the first run types a sell of 12 that needs it; at 10:00
 *          it is closed: its newest close is day 2's; after the evening it is day 3's, and the story takes its snapshot
 *   day 4  the provider's 2-for-1 split is recorded; the evenings of days 4 and 5 store their closes
 *   day 5  (17:05) the closed run's reading deep-equals the snapshot and the split is listed once as later (`afterClose`); a write dated after the close
 *          is refused; the second run takes back its answer and the removal of the owner's split dated day 3 is `ib-split-in-use`, naming the closed
 *          run; then "Filled as assumed" through day 2 books its two fills
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { roundDiv } from '../packages/core/src/money'
import { ibBooks, type IbCorrection, type IbCycleParams } from '../packages/strategies/src/infinite-buying'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { logOf, morning, orderLine, orderLinesIn, px, sentOf, usd } from './e2e-ib-assumed-kit'
import { fillsOf } from './e2e-ib-capture-kit'
import { cancelText, checkVoidDay, markOf, partsText } from './e2e-ib-day-kit'
import { E } from './e2e-ib-fraction-end'
import { firstBuyOrders, normalOrders } from './e2e-ib-fills-msg'
import { heldOf, lf } from './e2e-ib-fills-kit'
import { cycle1 as ibtqCycle1, makeIbKit, SPLITS, type IbKit } from './e2e-ib-kit'
import { saveBody } from './e2e-ib-reverse-kit'
import { closeOthers } from './e2e-split-calendar-ib-kit'

const CL = 'IBCL'
const NAME = 'E2E IB closed'
const NAME2 = 'E2E IB closed 2'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const days: ISODate[] = [nextTradingDay(E(2))]
while (days.length < 6) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 5), from the one after the fraction-cash step's last; day 1b stands between days 1 and 2. */
export const L = (n: number): ISODate => days[n === 1 ? 0 : n]!
const L1B = days[1]!

const CLOSES: Record<string, string> = { [prevTradingDay(L(1))]: '10.00', [L(1)]: '10.00', [L1B]: '9.80', [L(2)]: '9.80', [L(3)]: '9.60', [L(4)]: '4.70', [L(5)]: '4.10' }
const PRE: Record<string, string> = { [L(1)]: '10.00', [L1B]: '10.00', [L(2)]: '9.80', [L(3)]: '9.60' }
const cycle1: IbCycleParams = { ...ibtqCycle1, startDate: L(1) }
const OWNER_SPLIT = { effectiveOn: L(3), ratioNum: 3, ratioDen: 2 }
const LATER = [{ effectiveOn: L(4), ratioNum: 2, ratioDen: 1, afterClose: true }]

const headOf = (name: string, date: ISODate): string => t('ib-orders-head', 'en', { name, ticker: CL, date, cycle: 1 })
const withoutLater = (x: any): any => { const { laterSplits: _later, ...rest } = x; return rest }

/** What a closed run reads as: the figures the close date freezes. `laterSplits` is left out: it is what changes. */
async function frozen(k: IbKit) {
  const d = await k.detail()
  const cycles = (await k.get(`/ib/runs/${k.state.id}/cycles`)) as any[]
  return {
    books: d.books, lastClose: d.lastClose, planLastClose: d.plan.lastClose, prevCloses: d.plan.prevCloses, t: d.plan.t, mode: d.plan.mode, date: d.plan.date,
    cycle: withoutLater(d.cycle), cycles: cycles.map(withoutLater), log: (await k.log()).map(withoutLater),
  }
}

/** True when the message has exactly the order lines of `orders` (the plan's, in wire form): no row missing, none extra. */
const hasOrders = (text: string | undefined, orders: any[]): boolean => text !== undefined && orderLinesIn(text).length === orders.length && orders.every((o) => text.includes(orderLine(o)))

/** Runs the evening job of `day`, checks that it stored the close of IBCL, and leaves the clock at 17:05 that day. */
async function eve(k: IbKit, day: ISODate): Promise<void> {
  const res: any = await k.evening(day)
  k.clock(day, '17:05')
  k.c.ok(res.stored === 1 && res.behind === 0, `the evening job of ${day} stored the close of ${CL}: ${JSON.stringify(res)}`)
}

/** The block of /status about run `id`. */
async function statusBlock(k: IbKit, id: number): Promise<string | undefined> {
  const before = k.c.bot.msgs.length
  await k.c.bot.onStatus('chat-1')
  return k.c.bot.msgs.slice(before).flatMap((m) => m.text.split('\n\n')).find((b) => b.startsWith(t('ib-run-line', 'en', { id, ticker: CL })))
}

export async function checkIbClosed(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: CL, name: NAME, closes: CLOSES, highs: { [L1B]: '11.60' }, pre: PRE, splits: { [L(4)]: { numerator: 2, denominator: 1 } } })
  k.install()
  try {
    const run1 = { name: NAME, ticker: CL }
    const run2 = { name: NAME2, ticker: CL }
    const ledger = k.ledger.fills
    const runs = () => `/ib/runs/${k.state.id}`
    const create = async (name: string): Promise<number> => {
      const res = await k.send('POST', '/ib/runs', { name, ticker: CL, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
      c.ok(res.status === 201, `POST /api/ib/runs ${CL} "${name}" (20 splits, pool 2000.00, cost 0) -> 201`)
      return ((await jsonOf(res)) as { id: number }).id
    }

    // ---- day 1: both runs are created and get their first buy; 10 sh are typed on the first run
    k.clock(L(1), '04:00')
    await closeOthers(k)
    k.state.id = await create(NAME)
    const id2 = await create(NAME2)
    const day1 = await morning(k, L(1))
    const mainRow = orderLine(firstBuyOrders(usd('10.00'))[0]!)
    const mineOn = (msgs: string[], name: string, day: ISODate): string[] => msgs.filter((m) => m.startsWith(headOf(name, day)))
    const plan1 = (await k.detail()).plan.orders
    const plan1b = ((await k.get(`/ib/runs/${id2}`)) as any).plan.orders
    c.ok(day1.counts.sent === 2 && day1.msgs.length === 2 && mineOn(day1.msgs, NAME, L(1)).length === 1 && mineOn(day1.msgs, NAME2, L(1)).length === 1 && day1.msgs.every((m) => m.includes(mainRow))
      && hasOrders(mineOn(day1.msgs, NAME, L(1))[0], plan1) && hasOrders(mineOn(day1.msgs, NAME2, L(1))[0], plan1b),
    `day 1: both runs get their first buy, one message each, with exactly the ${plan1.length} rows of the plan, the main row "${mainRow}": ${JSON.stringify(day1.counts)}`)
    k.clock(L(1), '10:00')
    const typed = await k.send('POST', `${runs()}/fills`, { side: 'buy', shares: 10, price: '10.00', filledOn: L(1) })
    lf(k, 'buy', 10, '10.00', L(1))
    c.ok(typed.status === 201, `a typed buy of 10 sh at 10.00 dated day 1 (${L(1)}) on the first run -> 201`)
    await eve(k, L(1))

    // ---- day 1b: both runs get orders; the owner's pause of the first run at 10:00 cancels its day, and the resume sends nothing
    const day1b = await morning(k, L1B)
    const sent1b = await sentOf(k, L1B)
    const mine1b = mineOn(day1b.msgs, NAME, L1B)
    c.ok(day1b.counts.sent === 2 && day1b.msgs.length === 2 && mine1b.length === 1 && k.normalLines(L1B, true).every((l) => mine1b[0]!.includes(l)) && hasOrders(mine1b[0], sent1b)
      && mineOn(day1b.msgs, NAME2, L1B).length === 1, `day 1b: both runs get their orders, the first run's on its 10 sh: ${JSON.stringify(day1b.counts)}`)
    const parts1b = await partsText(k, L1B)
    k.clock(L1B, '10:00')
    const beforePause = k.httpSent.length
    const paused1b = await k.send('PATCH', runs(), { status: 'paused' })
    const cancel = k.httpSent.slice(beforePause)
    c.ok(paused1b.status === 200 && same(cancel, [cancelText(k, L1B, sent1b, { cause: 'pause' })]) && (await markOf(k, L1B))?.by.cause === 'pause' && (await partsText(k, L1B)) === parts1b,
      `the first run is paused: the one message is the cancel message, whole, the day is marked and its parts are as sent: ${cancel[0]}`)
    const beforeResume = k.httpSent.length
    const resumed = await k.send('PATCH', runs(), { status: 'active' })
    const resend = await k.send('POST', `${runs()}/resend`)
    const refusal = await jsonOf(resend)
    const noMore = await morning(k, L1B, false, '11:00')
    const cancelledPlan = (await k.detail()).plan
    c.ok(resumed.status === 200 && resend.status === 409 && refusal.error === 'ib-nothing-to-send' && noMore.msgs.length === 0 && noMore.counts.sent === 0 && k.httpSent.length === beforeResume
      && cancelledPlan.blocked === 'cancelled' && cancelledPlan.orders.length === 0 && (await partsText(k, L1B)) === parts1b,
      `resumed the same day: no orders, "Resend" -> 409 ib-nothing-to-send, a pass sends nothing and the plan is blocked cancelled: ${JSON.stringify(noMore.counts)}`)
    await eve(k, L1B)

    // ---- day 2: both runs get orders; the close fills the first run's main row and average row; paused after the close, which cancels nothing
    const day2 = await morning(k, L(2))
    const plan2 = normalOrders(cycle1, ledger, L(2))
    const lines2 = k.normalLines(L(2), true)
    const mine = mineOn(day2.msgs, NAME, L(2))
    const plan2Sent = (await k.detail()).plan.orders
    c.ok(day2.counts.sent === 2 && day2.msgs.length === 2 && mine.length === 1 && lines2.every((l) => mine[0]!.includes(l)) && mineOn(day2.msgs, NAME2, L(2)).length === 1
      && hasOrders(mine[0], plan2Sent) && hasOrders(mineOn(day2.msgs, NAME2, L(2))[0], ((await k.get(`/ib/runs/${id2}`)) as any).plan.orders),
    `day 2: the first run's orders on its 10 sh (${lines2.length} rows, the main row "${lines2[0]}") and the second run's, each with exactly the rows of its plan: ${JSON.stringify(day2.counts)}`)
    await checkVoidDay(k, L1B, { shares: 10, cashCents: 190_000 }, 'reached')
    await eve(k, L(2))
    const beforeLate = k.httpSent.length
    c.ok((await k.send('PATCH', runs(), { status: 'paused' })).status === 200 && k.httpSent.length === beforeLate && (await markOf(k, L(2))) === null,
      'the first run is paused after the close: nothing is sent and day 2 has no cancel mark')
    const [main2, average2] = plan2 as [typeof plan2[0], typeof plan2[0]]
    lf(k, 'buy', main2.shares, '9.80', L(2))
    lf(k, 'buy', average2.shares, '9.80', L(2))
    const open = await k.detail()
    c.ok(open.run.status === 'paused' && open.pendingCount === 1 && open.books.shares === heldOf(ledger) && open.plan.assumedDays.length === 1 && open.plan.assumedDays[0].date === L(2),
      `the first run is paused with one open assumed day, ${L(2)}: its main and average rows (${main2.shares} + ${average2.shares} sh at 9.80) count, ${open.books.shares} sh in all`)

    // ---- day 3, 04:30: the job sends the paused run one line and writes one paused row; the retry pass sends nothing for it
    const pausedLine = t('ib-paused-day-one', 'en', { name: NAME, ticker: CL })
    const named = (msgs: string[]) => msgs.filter((m) => m.includes(`${NAME}  ${CL}`))
    const day3 = await morning(k, L(3))
    c.ok(same(named(day3.msgs), [pausedLine]) && day3.msgs.filter((m) => m.startsWith(headOf(NAME2, L(3)))).length === 1 && (await logOf(k, L(3), 'paused')).length === 1
      && (await logOf(k, L(3), 'morning')).length === 0, `day 3: exactly one message names the first run, "${pausedLine}", with one paused row and no morning row: ${JSON.stringify(day3.counts)}`)
    const retry = await morning(k, L(3), true)
    c.ok(named(retry.msgs).length === 0 && (await logOf(k, L(3), 'paused')).length === 1, 'the retry pass sends nothing for the first run and writes no second paused row')
    const books3 = ibBooks(cycle1, ledger, [])
    const block = await statusBlock(k, k.state.id)
    c.ok(block === [t('ib-run-line', 'en', { id: k.state.id, ticker: CL }), t('ib-status-paused', 'en'), t('ib-holdings', 'en', { shares: books3.shares, cash: px(BigInt(books3.cashCents) * 100n) }),
      t('ib-no-log', 'en'), t('ib-status-assumed-one', 'en')].join('\n'), `/status lists the first run, paused, with "1 day to settle": ${JSON.stringify(block)}`)

    // ---- day 3, 09:00 and 09:30: the second run enters an owner's 3-for-2 split; the first run assumes it and types a sell that needs it
    k.clock(L(3), '09:00')
    const entered = await k.send('POST', `/ib/runs/${id2}/splits`, OWNER_SPLIT)
    const { id: answerId, applied } = await jsonOf(entered)
    const split: IbCorrection[] = [{ id: 1, kind: 'split', ...OWNER_SPLIT }]
    const assumed = (await k.detail()).plan.assumedSplits
    c.ok(entered.status === 201 && applied === true && assumed.length === 1 && assumed[0].source === 'owner' && assumed[0].effectiveOn === L(3)
      && assumed[0].sharesBefore === heldOf(ledger) && assumed[0].shares === ibBooks(cycle1, ledger, split).shares,
    `the second run enters an owner's 3-for-2 split dated ${L(3)} -> 201, answered for it only; the first run assumes it: ${assumed[0]?.sharesBefore} -> ${assumed[0]?.shares} sh`)
    k.clock(L(3), '09:30')
    const sale = await k.send('POST', `${runs()}/fills`, { side: 'sell', shares: 12, price: '9.60', filledOn: L(3) })
    lf(k, 'sell', 12, '9.60', L(3))
    c.ok(sale.status === 201, 'the first run types a sell of 12 sh at 9.60 dated day 3 -> 201: its 10 typed shares are 15 after the split, so the sell needs it')

    // ---- day 3, 10:00: the first run is closed; day 3's close is not stored yet, so it reads at day 2's, through the split
    k.clock(L(3), '10:00')
    c.ok((await k.send('PATCH', runs(), { status: 'closed' })).status === 200, 'the first run is closed -> 200')
    const books = ibBooks(cycle1, ledger, split)
    const evalAt = (close: bigint): number => Number(roundDiv(close * BigInt(books.shares), 100n))
    const near = roundDiv(usd('9.80') * 2n, 3n)
    const closed = await k.detail()
    c.ok(closed.run.status === 'closed' && closed.run.closedOn === L(3) && closed.lastClose.date === L(2) && closed.lastClose.close === near.toString()
      && closed.books.shares === books.shares && closed.books.avg === books.avg.toString() && closed.books.cashCents === books.cashCents
      && closed.books.evalCents === evalAt(near) && closed.books.valueCents === evalAt(near) + books.cashCents,
    `GET: status closed, closedOn ${L(3)}; the newest close is ${L(2)}'s 9.80 read through the split (${px(near)}), the ${books.shares} sh are worth ${evalAt(near)}c: ${JSON.stringify([closed.lastClose, closed.books])}`)

    // ---- day 3, evening: its close is stored; the reading moves once, to day 3's close, and the story takes its snapshot
    await eve(k, L(3))
    const snapshot = await frozen(k)
    const at3 = usd('9.60')
    const cycles3 = snapshot.cycles
    c.ok(snapshot.lastClose.date === L(3) && snapshot.lastClose.close === at3.toString() && snapshot.books.evalCents === evalAt(at3) && snapshot.books.valueCents === evalAt(at3) + books.cashCents
      && snapshot.books.shares === books.shares && cycles3.length === 1 && cycles3[0].ended === false && snapshot.log.length > 0 && snapshot.log.every((r: any) => r.tradeDate <= L(3)),
    `after the evening the newest close is ${L(3)}'s ${px(at3)} and the value is at it (${evalAt(at3)}c): ${JSON.stringify([snapshot.lastClose, snapshot.books])}`)

    // ---- days 4 and 5: the provider's 2-for-1 split is recorded, closes are stored at prices that would move the value
    k.clock(L(4), '04:30')
    await k.recordReported(L(4))
    await eve(k, L(4))
    await eve(k, L(5))
    const stored = await k.stored()
    c.ok(same((await k.repos.priceSplitRepo.listForTicker(CL)).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`), [`${L(3)} 3:2 owner`, `${L(4)} 2:1 provider`])
      && stored.get(L(1)) === roundDiv(usd('10.00'), 2n) && stored.get(L(2)) === roundDiv(usd('9.80'), 2n) && stored.get(L(3)) === roundDiv(usd('9.60'), 2n) && stored.get(L(4)) === usd('4.70') && stored.get(L(5)) === usd('4.10'),
    `the provider's split is recorded next to the owner's, the stored closes of ${L(1)} to ${L(3)} are halved (${[L(1), L(2), L(3)].map((d) => px(stored.get(d)!)).join(', ')}), days 4 and 5 are stored: 4.70 and 4.10`)
    const after = await frozen(k)
    c.ok(same(after, snapshot), `the closed run reads as it did at its close: books, closes, plan, cycles and log deep-equal the snapshot (${JSON.stringify(after.books)})`)
    const detail = await k.detail()
    const cycles = (await k.get(`${runs()}/cycles`)) as any[]
    const log = await k.log()
    c.ok(same(detail.plan.assumedSplits, assumed) && detail.plan.assumedSplits.every((s: any) => s.effectiveOn !== L(4)) && cycles.length === 1 && same(cycles[0].laterSplits, LATER)
      && log.length === snapshot.log.length && log.every((r) => same(r.laterSplits, LATER)),
    `the run page has no assumed split of ${L(4)}; GET /cycles lists it once on the latest cycle, afterClose true, and the ${log.length} log rows carry it; no cycle row is added`)

    // ---- writes dated after the close are refused
    const fillsBefore = (await fillsOf(k)).length
    const correctionsBefore = ((await k.get(`${runs()}/corrections`)) as any[]).length
    const closedAfter = { error: 'ib-run-closed-after', closedOn: L(3) }
    const late = await k.send('POST', `${runs()}/fills`, { side: 'buy', shares: 1, price: '4.70', filledOn: L(4) })
    const lateSplit = await k.send('POST', `${runs()}/corrections`, { kind: 'split', effectiveOn: L(4) })
    c.ok(late.status === 422 && same(await jsonOf(late), closedAfter) && lateSplit.status === 422 && same(await jsonOf(lateSplit), closedAfter)
      && (await fillsOf(k)).length === fillsBefore && ((await k.get(`${runs()}/corrections`)) as any[]).length === correctionsBefore,
    `a fill dated ${L(4)} and an answer to the split of ${L(4)} -> 422 ib-run-closed-after with closedOn ${L(3)}; nothing is written`)
    const cash = await k.send('POST', `${runs()}/corrections`, { kind: 'cash', amountCents: 500 })
    const runBefore = (await k.detail()).run
    const settings = await k.send('POST', `${runs()}/settings`, await saveBody(k, 150))
    c.ok(cash.status === 409 && same(await jsonOf(cash), { error: 'ib-run-closed' }) && settings.status === 409 && same(await jsonOf(settings), { error: 'ib-run-closed' })
      && ((await k.get(`${runs()}/corrections`)) as any[]).length === correctionsBefore && same((await k.detail()).run, runBefore),
    'a cash correction and a settings save -> 409 ib-run-closed; nothing is written and the run\'s settings are as they were')
    // ---- D3: the second run takes back its answer; the owner's split of day 3 cannot be removed while the closed run's booked sell needs it (before the press below books the buys)
    const back = await k.send('DELETE', `/ib/runs/${id2}/corrections/${answerId}`)
    const removed = await k.send('DELETE', `/ib/runs/${id2}/splits/${L(3)}`)
    c.ok(back.status === 204 && removed.status === 422 && same(await jsonOf(removed), { error: 'ib-split-in-use', runs: [k.state.id] })
      && same((await k.repos.priceSplitRepo.listForTicker(CL)).map((s) => `${s.effectiveOn} ${s.source}`), [`${L(3)} owner`, `${L(4)} provider`]),
    `the second run takes back its answer (204) and removes the owner's split dated ${L(3)} -> 422 ib-split-in-use naming the closed run #${k.state.id}; the split stays`)
    // ---- "Filled as assumed" through day 2 books its two fills, the books read the same
    const settle = await k.send('POST', `${runs()}/assumed`, { through: L(2) })
    const settled = await jsonOf(settle)
    const booked = await k.detail()
    c.ok(settle.status === 200 && settled.days.length === 1 && settled.days[0].date === L(2) && settled.left.length === 0 && (await fillsOf(k)).length === fillsBefore + settled.fillIds.length
      && settled.fillIds.length === 2 && booked.pendingCount === 0 && same(booked.books, snapshot.books),
    `"Filled as assumed" through ${L(2)} -> 200: its two fills are booked and the books read the same: ${JSON.stringify(settled)}`)

    c.ok(((await k.get(`/ib/runs/${id2}`)) as any).run.status === 'active', 'the second run was active all story')
    c.ok((await k.send('PATCH', `/ib/runs/${id2}`, { status: 'closed' })).status === 200, `the second run of ${CL} is closed`)
  } finally {
    k.restore()
  }
}
