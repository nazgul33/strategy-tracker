/**
 * Typed and confirmed fills against assumed days (fix group G5), the last Infinite Buying step of the operator e2e: one run on a ticker of its own
 * (IBFV: 20 splits, pool 2000.00, cost 0) over eight trading days after the price step's last, through the real HTTP app and the real 04:30 job.
 * The story books nothing it does not say; the prices are in e2e-ib-fills-kit.ts. Every orders message of the story is the job's and is compared
 * whole against a message built from the story's own ledger (e2e-ib-fills-msg.ts). A day's orders are stored once: a write that changes them gets
 * the one plain notice and answers `orders: 'differ'`, and every answer that can send says `orders`.
 *   1  "Filled as assumed" for day 1 is undone: the run page's `lastSettle` is undoable, the route answers its days and fills, they are gone, and a
 *      second undo is 404
 *   2  after a new settle and a typed fill the undo answers 409 ib-settle-has-later until the typed fill is deleted again
 *   3  (e2e-ib-fills-rows.ts) a day settled with "Edit and book" keeps its screenshot row, which the view lists beside the booked fill; a confirm by
 *      hand books it; the "Edit and book" is told once as changing the sent orders, its Undo makes them match again and nothing is sent again
 *   4  (e2e-ib-fills-rows.ts) a waiting row no order matches is given the order kind take-profit and booked with it: the day's other assumed fills
 *      still count
 *   5  (e2e-ib-fills-rows.ts) a confirm with no `seen` is 422 invalid-body
 *   6  (e2e-ib-fills-end.ts) a typed sell-out of every share dated after two open assumed days asks for the cycle's end and lists them; accepted, it
 *      books both days and the next order day's job opens cycle 2 on those books
 *   7  (e2e-ib-fills-end.ts) a sell-out with an earlier flagged day is refused, asked or not, until that day is booked with "Edit and book"
 */
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { morning, usd } from './e2e-ib-assumed-kit'
import { call, fillsOf, marksOf } from './e2e-ib-capture-kit'
import { booksChanged, kindsOf, linesText, partsText } from './e2e-ib-day-kit'
import { checkFillsEnd } from './e2e-ib-fills-end'
import { cycle1, eve, F, FV, FV_NAME, lf, makeFillsKit, mark, NOTHING } from './e2e-ib-fills-kit'
import { dayBlock, firstBuyOrders, normalOrders, ordersMessage } from './e2e-ib-fills-msg'
import { checkFillsRows } from './e2e-ib-fills-rows'
import { SPLITS, type IbKit } from './e2e-ib-kit'
import { closeOthers } from './e2e-split-calendar-ib'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkIbFills(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const k = makeFillsKit(c, dayDeps, http, sent)
  k.install()
  try {
    await create(k)
    await undoSettle(k)
    await checkFillsRows(k)
    await checkFillsEnd(k)
  } finally {
    k.restore()
  }
}

async function create(k: IbKit): Promise<void> {
  const { c } = k
  k.clock(F(1), '04:00')
  await closeOthers(k)
  const created = await k.send('POST', '/ib/runs', { name: FV_NAME, ticker: FV, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
  c.ok(created.status === 201, `POST /api/ib/runs ${FV} (20 splits, pool 2000.00, cost 0) -> 201`)
  k.state.id = ((await jsonOf(created)) as { id: number }).id
}

// ---- 1 and 2. the Undo of the last settle -------------------------------------------------------------------------------------------------------
async function undoSettle(k: IbKit): Promise<void> {
  const { c } = k
  const ref = '$40.00'
  const day1 = await morning(k, F(1))
  c.ok(day1.counts.sent === 1 && same(day1.msgs, [ordersMessage({ date: F(1), cycle: 1, params: cycle1, fills: k.ledger.fills, last: ref, ref, orders: firstBuyOrders(usd('40.00')) })]),
    `day 1: the first buy is sent, one message, whole: ${JSON.stringify(day1.counts)}`)
  await eve(k, F(1))
  const bought = lf(k, 'buy', 2, '40.00', F(1))
  const block1 = dayBlock(F(1), '40.00', firstBuyOrders(usd('40.00')), { main: bought.price })
  const day2 = await morning(k, F(2))
  c.ok(day2.counts.sent === 1 && same(day2.msgs, [ordersMessage({
    date: F(2), cycle: 1, params: cycle1, fills: k.ledger.fills, last: ref, ref, blocks: [block1], orders: normalOrders(cycle1, k.ledger.fills, F(2)),
  })]), 'day 2: one message, whole: day 1 explained as assumed filled, the orders on the two assumed shares')
  k.clock(F(2), '10:00')
  const open = await k.detail()
  c.ok(open.pendingCount === 1 && open.lastSettle === null && (await fillsOf(k)).length === 0 && (await marksOf(k)).length === 0, 'day 1 is assumed filled: one day pending, no settle record, nothing booked')

  // The orders do not change when what the plan assumed is booked, so the settle and its Undo send nothing.
  const parts = await partsText(k, F(2))
  const sentBySettle = mark(k)
  const settled = await call(k, 'POST', '/assumed', { through: F(1) })
  const settledBody = await jsonOf(settled)
  const last = (await k.detail()).lastSettle
  c.ok(settled.status === 200 && same({ ...settledBody, fillIds: settledBody.fillIds.length }, { days: [{ date: F(1), fills: 1 }], left: [], fillIds: 1, orders: null }) && same(sentBySettle(), NOTHING)
    && same(await marksOf(k), [`${F(1)} assumed`]) && (await fillsOf(k)).length === 1
    && last.how === 'assumed' && same(last.days, [F(1)]) && last.fills === 1 && last.undoable === true && last.blockedBy === null && new Date(last.at).toISOString() === last.at,
  `"Filled as assumed" for day 1 -> 200 with orders null and no message; the run page's lastSettle is undoable: ${JSON.stringify(last)}`)

  const before = await k.detail()
  const sentByUndo = mark(k)
  const undone = await call(k, 'DELETE', `/settles/${last.id}`)
  const undoneBody = await jsonOf(undone)
  const after = await k.detail()
  c.ok(undone.status === 200 && same(undoneBody, { days: [F(1)], fills: 1, orders: null }) && same(sentByUndo(), NOTHING) && (await fillsOf(k)).length === 0 && (await marksOf(k)).length === 0
    && after.pendingCount === 1 && after.lastSettle === null && same(after.books, before.books) && after.plan.assumedDays.some((d: any) => d.date === F(1) && d.open === true),
  `DELETE /settles/${last.id} -> 200 ${JSON.stringify(undoneBody)}, no message: the fill and the mark are gone, day 1 is assumed again (one day pending, the same books)`)
  const again = await call(k, 'DELETE', `/settles/${last.id}`)
  c.ok(again.status === 404 && same(await jsonOf(again), { error: 'not found' }), 'a second undo of the same settle -> 404')

  // 2. A new settle, then a typed fill: the settle has a later entry, and the typed share changes the books the day's orders were made on.
  const sentBySecond = mark(k)
  const resettled = await call(k, 'POST', '/assumed', { through: F(1) })
  const resettledBody = await jsonOf(resettled)
  const second = (await k.detail()).lastSettle
  const typed = await call(k, 'POST', '/fills', { side: 'buy', shares: 1, price: '40.00', filledOn: F(1) })
  const typedId = ((await jsonOf(typed)) as { id: number }).id
  const withTyped = await k.detail()
  const blocked = withTyped.lastSettle
  const told = { web: [booksChanged(k, F(2))], job: [] }
  const onThree = normalOrders(cycle1, [...k.ledger.fills, { ...k.ledger.fills.at(-1)!, id: typedId, shares: 1 }], F(2))
  c.ok(resettled.status === 200 && same({ ...resettledBody, fillIds: resettledBody.fillIds.length }, { days: [{ date: F(1), fills: 1 }], left: [], fillIds: 1, orders: null }) && typed.status === 201 && blocked.id === second.id && blocked.undoable === false && blocked.blockedBy === 'later-entry'
    && same(sentBySecond(), told) && (await partsText(k, F(2))) === parts && withTyped.sent === 'differs' && linesText(withTyped.plan.orders) === linesText(onThree) && (await kindsOf(k, F(2))) === 'changed,morning',
  `after a new settle and a typed fill the settle is not undoable; the one message is the plain notice, the stored parts are as sent and the run page plans on 3 sh: ${JSON.stringify(blocked)}`)
  const refused = await call(k, 'DELETE', `/settles/${second.id}`)
  c.ok(refused.status === 409 && same(await jsonOf(refused), { error: 'ib-settle-has-later' }) && (await fillsOf(k)).length === 2 && same(await marksOf(k), [`${F(1)} assumed`]) && same(sentBySecond(), told),
    'the undo -> 409 ib-settle-has-later, nothing deleted, nothing sent')
  const removed = await call(k, 'DELETE', `/fills/${typedId}`)
  const back = await k.detail()
  c.ok(removed.status === 204 && back.lastSettle.undoable === true && same(sentBySecond(), told) && back.sent === 'same' && (await partsText(k, F(2))) === parts && (await kindsOf(k, F(2))) === 'changed,morning',
    'the typed fill is deleted again -> 204: a later write that is gone no longer blocks the settle, the sent orders match the books again and nothing more is sent')
}
