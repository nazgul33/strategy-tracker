/**
 * IB screenshot intake, the operator e2e: one Infinite Buying run on a ticker of its own (IBCP: 20 splits, pool 2000.00, cost 0.1 %, compounding off)
 * through the real HTTP app, the real 04:30 and evening jobs, the real capture routing and the bot's handlers, on the scratch database, over the
 * trading days after the assumed-fills story. e2e-ib-capture-kit.ts says what each day's close and high do to the orders sent that morning.
 *   here:  5a. a screenshot of a day booked with "Filled as assumed": every fill dropped
 *          1-4. five rows wait with their labels, the same screenshot is a duplicate, Confirm checked books the two as expected, the one that
 *               differs is booked by a press of that row alone, the other two are rejected and the screenshot goes with the last decision
 *   more:  5b. rows wait while their day is booked with "Filled as assumed": already booked, held back by the view
 *          8-10. a sell only an earlier assumed buy can carry, a row for the take-profit order, a waiting row that holds nothing
 *          6, 7. the Telegram question and a pinned photo, a ticker shared with a VR run
 *          12. a fill typed by hand while its row waits
 *   keep:  an edited row booked by a press with its keep tick, a sibling rejected, the two Vision review pages,
 *          and Confirm checked keeping the screenshot of the row it keeps (e2e-ib-capture-keep.ts)
 *   11. the counts of the run page, the runs list, the dashboard and /status are checked wherever rows wait or have just been decided.
 */
import { prevTradingDay } from '../packages/calendar/src/index'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { AQ_COST_PPM, AQ_POOL_CENTS, AQ_SPLITS, evening, logOf, morning, partsOf, usd } from './e2e-ib-assumed-kit'
import {
  CP, CP_NAME, NO_LABELS, P, books, call, fill, feeOf, fillsOf, followsRows, imageStatus, makeCaptureKit, marksOf, newestSent, outcomeOf, pendingOf, pressExpected, pressRow, readFill, upload, at,
  type Ledger,
} from './e2e-ib-capture-kit'
import { checkCaptureDays } from './e2e-ib-capture-more'
import { booksChanged, partsText } from './e2e-ib-day-kit'
import type { IbKit } from './e2e-ib-kit'

export async function checkIbCapture(c: E2eCtx, dayDeps: DayDeps, httpDeps: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const k = makeCaptureKit(c, dayDeps, httpDeps, sent)
  k.install()
  try {
    const ledger = await firstTwoDays(k)
    await fiveRows(k, ledger)
    await checkCaptureDays(k, ledger)
  } finally {
    k.restore()
  }
}

// ---- days 1 and 2; 5a. a screenshot of a day that "Filled as assumed" booked ------------------------------------------------------------------
async function firstTwoDays(k: IbKit): Promise<Ledger> {
  const { c } = k
  // The runs of the stories before this one are closed, so that the 04:30 job serves this run alone.
  k.clock(P(1), '04:00')
  for (const r of ((await k.get('/ib/runs')) as any[]).filter((x) => x.status !== 'closed')) {
    c.ok((await k.send('PATCH', `/ib/runs/${r.id}`, { status: 'closed' })).status === 200, `the earlier run #${r.id} is closed before this story`)
  }
  const created = await k.send('POST', '/ib/runs', { name: CP_NAME, ticker: CP, poolCents: AQ_POOL_CENTS, splits: AQ_SPLITS, compounding: false, costPpm: AQ_COST_PPM })
  c.ok(created.status === 201, 'POST /api/ib/runs IBCP (20 splits, pool 2000.00, compounding off, cost 0.1 %) -> 201')
  k.state.id = ((await jsonOf(created)) as { id: number }).id

  // Day 1: the first buy, 2 sh at round_cent(40.00 x 1.10) = 44.00. The close 40.00 is under it: it fills at the close.
  const day1 = await morning(k, P(1))
  const [first] = await newestSent(k, P(1))
  c.ok(day1.counts.sent === 1 && first!.kind === 'main' && first!.price === usd('44.00').toString() && first!.shares === 2, `day 1: the first buy is 2 sh at $44.00: ${JSON.stringify(day1.counts)}`)
  await evening(k, P(1))
  const ledger: Ledger = [fill('buy', 2, '40.00', P(1))]
  await books(k, 'day 1 is assumed filled', ledger)

  await morning(k, P(2))
  k.clock(P(2), '10:00')
  const settled = await call(k, 'POST', '/assumed', { through: P(1) })
  const body = await jsonOf(settled)
  c.ok(settled.status === 200 && JSON.stringify(body.days) === JSON.stringify([{ date: P(1), fills: 1 }]) && body.orders === null, `"Filled as assumed" for day 1 -> 200, nothing to send again: ${JSON.stringify(body)}`)
  const [assumedFill] = await fillsOf(k)
  c.ok(assumedFill.source === 'assumed' && assumedFill.orderKind === 'main' && String(assumedFill.orderPrice) === first!.price, 'the first buy is booked with source assumed, kind main and the order\'s price')
  await books(k, 'after the press', ledger)

  // The screenshot of the same fill: the booked fill equals it by side, day, shares, price and order price, so it is dropped and nothing waits.
  const events = await upload(k, [readFill(first!, P(1), '40.00')], 'ibcp-day-1')
  c.ok(events.length === 1 && JSON.stringify(events) === outcomeOf(k, { waiting: 0, dropped: 1, possibleDuplicates: 0, labels: NO_LABELS }),
    `a screenshot of day 1, booked by "Filled as assumed" -> every fill dropped, nothing waits: ${JSON.stringify(events)}`)
  c.ok((await pendingOf(k)).length === 0 && (await fillsOf(k)).length === 1, 'no row waits in the view and no fill was added')
  await followsRows(k, 'after the dropped screenshot', 0)
  await evening(k, P(2))
  return ledger
}

// ---- 1 to 4. five rows for an assumed day ---------------------------------------------------------------------------------------------------
async function fiveRows(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await morning(k, P(3))
  k.clock(P(3), '10:00')
  const sent2 = await newestSent(k, P(2))
  const [main, average, ladder, takeProfit] = sent2 as [typeof sent2[0], typeof sent2[0], typeof sent2[0], typeof sent2[0]]
  // Close 40.00 / high 40.40: the main row (over 45) and the average row (40.00) are at or over the close and fill at it; the ladder row (33.30) is
  // under it and does not; the take-profit (46.00) is over the high: uncertain, counted as not filled.
  c.ok(sent2.map((o) => o.kind).join() === 'main,average,ladder,take-profit' && BigInt(main.price!) >= usd('40.00') && average.price === usd('40.00').toString()
    && BigInt(ladder.price!) < usd('40.00') && BigInt(takeProfit.price!) > usd('40.40'), `day 2 sent ${sent2.map((o) => `${o.kind} ${o.shares}@${at(o.price)}`).join(', ')}`)
  ledger.push(fill('buy', main.shares, '40.00', P(2)), fill('buy', average.shares, '40.00', P(2)))
  const before = await books(k, 'day 2 is assumed filled (the main row and the average row)', ledger)
  c.ok(before.pendingCount === 1 && before.waitingCount === 0, 'one day is assumed and nothing waits')

  // 1. One screenshot: the two assumed fills, a fill for the ladder row (not filled by the close), a fill no order matches (its order price
  // is no order's) and a fill dated the trading day before the run began, a day on which no orders were sent.
  const noOrdersDay = prevTradingDay(P(1))
  const read = [
    readFill(main, P(2), '40.00'), readFill(average, P(2), '40.00'), readFill(ladder, P(2), '33.30'),
    { side: 'buy', ticker: CP, shares: 3, price: '40.00', date: P(2), orderPrice: '31.07' },
    { side: 'buy', ticker: CP, shares: 1, price: '40.00', date: noOrdersDay },
  ]
  c.ok(!sent2.some((o) => at(o.price) === '31.07') && (await partsOf(k, noOrdersDay)).length === 0, 'no order of day 2 has price 31.07, and no orders were sent on the day before the run')
  const events = await upload(k, read, 'ibcp-day-2')
  c.ok(JSON.stringify(events) === outcomeOf(k, { waiting: 5, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'as-expected': 2, differs: 1, 'not-expected': 1, 'no-orders': 1 } }),
    `upload -> ib-outcome: 5 waiting, labelled 2 as expected, 1 differs, 1 not expected, 1 no orders: ${JSON.stringify(events)}`)
  const rows = await pendingOf(k)
  const rowOf = (orderPrice: string | null, day = P(2)) => rows.find((r) => r.filledOn === day && r.orderPrice === orderPrice)
  const [rMain, rAverage, rLadder, rOther, rNone] = [rowOf(main.price), rowOf(average.price), rowOf(ladder.price), rowOf(usd('31.07').toString()), rowOf(null, noOrdersDay)]
  const capture = rows[0]?.captureId as number
  c.ok(rows.length === 5 && rows.every((r) => r.captureId === capture && r.dupPrice === null && r.hasImage === true && r.dateRead === true && r.disabled !== 'after-today'),
    `GET /pending/view shows 5 rows of one screenshot, none marked as a duplicate: ${JSON.stringify(rows.map((r) => [r.id, r.label]))}`)
  c.ok(rMain.label === 'as-expected' && rMain.order.kind === 'main' && rMain.order.outcome === 'filled' && rAverage.label === 'as-expected' && rAverage.order.kind === 'average' && rAverage.order.outcome === 'filled',
    'the fills of the main row and the average row are as expected, each naming its order')
  c.ok(rLadder.label === 'differs' && rLadder.order.kind === 'ladder' && rLadder.order.outcome === 'not-filled' && rOther.label === 'not-expected' && rOther.order === null
    && rNone.label === 'no-orders' && rNone.order === null, 'the ladder fill differs (its order was assumed not filled), the fill of price 31.07 is not expected, the one of the other day has no orders')
  const after = await k.detail()
  c.ok(JSON.stringify(after.books) === JSON.stringify(before.books) && after.pendingCount === 1 && (await fillsOf(k)).length === 1 && (await marksOf(k)).join() === `${P(1)} assumed`,
    'nothing is booked: the books still count the two assumed fills, one fill is booked, only day 1 has a mark')
  c.ok(await imageStatus(k, capture) === 200, 'the screenshot is kept while rows wait')
  await followsRows(k, 'five rows wait', 5)

  // 2. The same screenshot again.
  const again = await upload(k, read, 'ibcp-day-2')
  c.ok(JSON.stringify(again) === outcomeOf(k, 'duplicate') && (await pendingOf(k)).length === 5, `the same screenshot again -> ib-outcome duplicate, no row added: ${JSON.stringify(again)}`)

  // 3. Confirm checked with the two rows as expected ticked: the main row first, then the average row (both buys of one day, oldest id first).
  const sentBefore = k.httpSent.length
  const all = await pressExpected(k)
  const allBody = await jsonOf(all)
  c.ok(all.status === 200 && JSON.stringify(allBody) === JSON.stringify({
    days: [{ day: P(2), groups: [P(2)], booked: 2, deleted: 0, cleared: 0, applied: 0, settled: 0, status: 'done', refused: [] }], ask: null, orders: null,
  }), `POST /pending/confirm-checked -> day ${P(2)} done with booked 2, nothing to send again: ${JSON.stringify(allBody)}`)
  const booked = await fillsOf(k)
  const fillFor = (kind: string) => booked.find((f) => f.filledOn === P(2) && f.orderKind === kind)
  c.ok(booked.length === 3 && [main, average].every((o) => {
    const f = fillFor(o.kind)
    return f.source === 'capture' && f.side === 'buy' && f.shares === o.shares && String(f.price) === usd('40.00').toString() && String(f.orderPrice) === o.price && f.fee === feeOf('40.00', o.shares) && f.filledOn === P(2)
  }), 'two fills are booked with source capture, the kind and the order price of the order each matched, at the price read and the automatic fee')
  const settled = await k.detail()
  c.ok((await marksOf(k)).join() === `${P(1)} assumed` && settled.pendingCount === 0 && JSON.stringify(settled.books) === JSON.stringify(before.books)
    && settled.plan.assumedDays.length === 0, 'day 2 is settled by the fills and no mark was written; the books are what they were on the assumption')
  c.ok(k.httpSent.length === sentBefore && (await logOf(k, P(3), 'resend')).length === 0 && settled.sent === 'same', 'the orders did not change: nothing was sent and nothing is to tell')
  const left = await pendingOf(k)
  c.ok(left.map((r) => r.label).sort().join() === 'differs,no-orders,not-expected', 'the three other rows (the ladder fill, the fill no order matches and the row dated before the run began) still wait')
  await books(k, 'after Confirm checked', ledger)

  // 4. The row that differs, booked by a press of that row alone: the ladder buy is booked (a share more: the books no longer give day 3's orders).
  const [parts3, textsBefore] = [await partsText(k, P(3)), k.texts().length]
  const one = await pressRow(k, rLadder.id)
  const { days: oneDays, orders } = await jsonOf(one)
  const newest = (await fillsOf(k))[0]
  ledger.push(fill('buy', 1, '33.30', P(2)))
  c.ok(one.status === 200 && oneDays[0].status === 'done' && oneDays[0].booked === 1 && orders === 'differ' && newest.source === 'capture' && newest.orderKind === 'ladder' && String(newest.orderPrice) === ladder.price
    && String(newest.price) === usd('33.30').toString() && newest.shares === 1 && newest.fee === feeOf('33.30', 1), `press the ladder row alone -> done: a capture fill of kind ladder, orders ${orders}`)
  const changed = await books(k, 'after the ladder fill', ledger)
  c.ok(JSON.stringify(k.httpSent.slice(sentBefore)) === JSON.stringify([booksChanged(k, P(3))]) && k.texts().length === textsBefore && (await logOf(k, P(3), 'resend')).length === 0
    && (await partsText(k, P(3))) === parts3 && changed.sent === 'differs' && (await marksOf(k)).join() === `${P(1)} assumed`,
  'one plain notice and no orders: the parts of day 3 are as sent, the run page says they differ; still no mark')
  c.ok((await call(k, 'POST', `/pending/${rOther.id}/reject`)).status === 204 && await imageStatus(k, capture) === 200, 'reject the row that is not expected -> 204; the screenshot stays while the last row waits')
  c.ok((await call(k, 'POST', `/pending/${rNone.id}/reject`)).status === 204 && await imageStatus(k, capture) === 404, 'reject the row of the day with no orders -> 204; the last decision deletes the screenshot')
  const decided = [(await k.repos.ibPendingRepo.listForRun(k.state.id, 'rejected')).length, (await k.repos.ibPendingRepo.listForRun(k.state.id, 'pending')).length]
  c.ok(decided.join() === '2,0' && (await pendingOf(k)).length === 0, 'two rows are rejected, none waits')
  await followsRows(k, 'every row decided', 0)
  await evening(k, P(3))
}
