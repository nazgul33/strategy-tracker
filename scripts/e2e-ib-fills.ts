/**
 * Typed and confirmed fills against assumed days (fix group G5), the last Infinite Buying step of the operator e2e: one run on a ticker of its own
 * (IBFV: 20 splits, pool 2000.00, cost 0) over eight trading days after the price step's last, through the real HTTP app and the real 04:30 job.
 * The story books nothing it does not say; the prices are in e2e-ib-fills-kit.ts.
 *   1  "Filled as assumed" for day 1 is undone: the run page's `lastSettle` is undoable, the route answers its days and fills, they are gone, and a
 *      second undo is 404
 *   2  after a new settle and a typed fill the undo answers 409 ib-settle-has-later until the typed fill is deleted again
 *   3  a day settled with "Edit and book" leaves its screenshot row to "Confirm all" (skippedSettledByHand); a confirm by hand books it
 *   4  a waiting row no order matches is given the order kind take-profit and booked with it: the day's other assumed fills still count
 *   5  a confirm with no `seen` is 422 invalid-body
 *   6  (e2e-ib-fills-end.ts) a typed sell-out of every share dated after two open assumed days asks for the cycle's end and lists them; accepted, it
 *      books both days and the next order day's job opens cycle 2 on those books
 *   7  (e2e-ib-fills-end.ts) a sell-out with an earlier flagged day is refused until that day is booked with "Edit and book"
 */
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { filledKinds, morning, rowOf, sentOf } from './e2e-ib-assumed-kit'
import { at, call, fillsOf, marksOf, pendingOf, seenOf, upload } from './e2e-ib-capture-kit'
import { checkFillsEnd } from './e2e-ib-fills-end'
import { eve, F, FV, FV_NAME, makeFillsKit } from './e2e-ib-fills-kit'
import { SPLITS, type IbKit } from './e2e-ib-kit'
import { closeOthers } from './e2e-split-calendar-ib'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkIbFills(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const k = makeFillsKit(c, dayDeps, http, sent)
  k.install()
  try {
    await create(k)
    await undoSettle(k)
    await settledByHand(k)
    await savedKind(k)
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
  const day1 = await morning(k, F(1))
  c.ok(day1.counts.sent === 1 && day1.msgs.length === 1, `day 1: the first buy is sent: ${JSON.stringify(day1.counts)}`)
  await eve(k, F(1))
  await morning(k, F(2))
  k.clock(F(2), '10:00')
  const open = await k.detail()
  c.ok(open.pendingCount === 1 && open.lastSettle === null && (await fillsOf(k)).length === 0 && (await marksOf(k)).length === 0, 'day 1 is assumed filled: one day pending, no settle record, nothing booked')

  const settled = await call(k, 'POST', '/assumed', { through: F(1) })
  const settledBody = await jsonOf(settled)
  const last = (await k.detail()).lastSettle
  c.ok(settled.status === 200 && same(settledBody.days, [{ date: F(1), fills: 1 }]) && same(await marksOf(k), [`${F(1)} assumed`]) && (await fillsOf(k)).length === 1
    && last.how === 'assumed' && same(last.days, [F(1)]) && last.fills === 1 && last.undoable === true && last.blockedBy === null && new Date(last.at).toISOString() === last.at,
  `"Filled as assumed" for day 1 -> 200; the run page's lastSettle is undoable: ${JSON.stringify(last)}`)

  const before = await k.detail()
  const undone = await call(k, 'DELETE', `/settles/${last.id}`)
  const undoneBody = await jsonOf(undone)
  const after = await k.detail()
  c.ok(undone.status === 200 && same(undoneBody, { days: [F(1)], fills: 1, resent: false }) && (await fillsOf(k)).length === 0 && (await marksOf(k)).length === 0
    && after.pendingCount === 1 && after.lastSettle === null && same(after.books, before.books) && after.plan.assumedDays.some((d: any) => d.date === F(1) && d.open === true),
  `DELETE /settles/${last.id} -> 200 ${JSON.stringify(undoneBody)}: the fill and the mark are gone, day 1 is assumed again (one day pending, the same books)`)
  const again = await call(k, 'DELETE', `/settles/${last.id}`)
  c.ok(again.status === 404 && (await jsonOf(again)).error === 'not found', 'a second undo of the same settle -> 404')

  // 2. A new settle, then a typed fill: the settle has a later entry.
  const resettled = await call(k, 'POST', '/assumed', { through: F(1) })
  const second = (await k.detail()).lastSettle
  const typed = await call(k, 'POST', '/fills', { side: 'buy', shares: 1, price: '40.00', filledOn: F(1) })
  const typedId = ((await jsonOf(typed)) as { id: number }).id
  const blocked = (await k.detail()).lastSettle
  c.ok(resettled.status === 200 && typed.status === 201 && blocked.id === second.id && blocked.undoable === false && blocked.blockedBy === 'later-entry',
    `after a new settle and a typed fill the settle is not undoable: ${JSON.stringify(blocked)}`)
  const refused = await call(k, 'DELETE', `/settles/${second.id}`)
  c.ok(refused.status === 409 && same(await jsonOf(refused), { error: 'ib-settle-has-later' }) && (await fillsOf(k)).length === 2 && same(await marksOf(k), [`${F(1)} assumed`]),
    'the undo -> 409 ib-settle-has-later, nothing deleted')
  const removed = await call(k, 'DELETE', `/fills/${typedId}`)
  c.ok(removed.status === 204 && (await k.detail()).lastSettle.undoable === true, 'the typed fill is deleted again -> 204: a later write that is gone no longer blocks the settle')
}

// ---- 3. a day settled by hand: "Confirm all" leaves its screenshot row -------------------------------------------------------------------------
async function settledByHand(k: IbKit): Promise<void> {
  const { c } = k
  await eve(k, F(2))
  await morning(k, F(3))
  k.clock(F(3), '10:00')
  const sent2 = await sentOf(k, F(2))
  const main = sent2.find((o) => o.kind === 'main')!
  const average = sent2.find((o) => o.kind === 'average')!
  c.ok(filledKinds((await k.detail()).plan.assumedDays.find((d: any) => d.date === F(2))).join() === 'main,average', 'day 2 assumes the main row and the average row filled at the close 40.00')
  const events = await upload(k, [{ side: 'buy', ticker: FV, shares: average.shares, price: '40.00', date: F(2), orderPrice: at(average.price) }], 'ibfv-day-2')
  c.ok(events.length === 1 && events[0].outcome.waiting === 1 && events[0].outcome.labels['as-expected'] === 1, `a screenshot of the average fill of day 2: one row waits, as expected: ${JSON.stringify(events)}`)

  const booked = await call(k, 'PUT', `/assumed/${F(2)}`, { fills: [{ side: 'buy', shares: main.shares, price: '40.00', orderKind: 'main' }] })
  const [row] = await pendingOf(k)
  c.ok(booked.status === 201 && (await marksOf(k)).join() === `${F(1)} assumed,${F(2)} manual` && row.label === 'as-expected' && row.order.kind === 'average' && row.settledByHand === true,
    '"Edit and book" for day 2 with only the main row -> 201: the day is marked manual, and the waiting row is still as expected and says its day was settled by hand')
  const all = await call(k, 'POST', '/pending/confirm-all', {})
  const allBody = await jsonOf(all)
  c.ok(all.status === 200 && same(allBody, { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, skippedSettledByHand: 1, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null, resent: false })
    && (await pendingOf(k)).length === 1, `"Confirm all" books nothing and counts the row in skippedSettledByHand: ${JSON.stringify(allBody)}`)
  const confirmed = await call(k, 'POST', `/pending/${row.id}/confirm`, { seen: seenOf(row) })
  const [fill] = await fillsOf(k)
  c.ok(confirmed.status === 201 && fill.source === 'capture' && fill.orderKind === 'average' && fill.filledOn === F(2) && fill.shares === average.shares && String(fill.price) === '400000'
    && (await pendingOf(k)).length === 0, 'a confirm by hand books it: a capture fill of kind average dated day 2')
}

// ---- 4 and 5. a saved order kind; a confirm with no `seen` -----------------------------------------------------------------------------------
async function savedKind(k: IbKit): Promise<void> {
  const { c } = k
  await eve(k, F(3))
  await morning(k, F(4))
  k.clock(F(4), '10:00')
  const sent3 = await sentOf(k, F(3))
  const takeProfit = sent3.find((o) => o.kind === 'take-profit')!
  const day3 = (await k.detail()).plan.assumedDays.find((d: any) => d.date === F(3))
  c.ok(filledKinds(day3).join() === 'main,average' && takeProfit.shares > 1, 'day 3 assumes the main row and the average row filled at the close 38.00; its take-profit is for more than one share')
  await upload(k, [{ side: 'sell', ticker: FV, shares: 1, price: '44.00', date: F(3) }], 'ibfv-day-3')
  const [row] = await pendingOf(k)
  c.ok(row.label === 'not-expected' && row.order === null && row.orderKind === null && row.bookKind === null, 'a sell of 1 share for day 3 matches no order: not expected, and a confirm would book it with no order kind')

  const fillsBefore = (await fillsOf(k)).length
  const bare = await call(k, 'POST', `/pending/${row.id}/confirm`, {})
  c.ok(bare.status === 422 && same(await jsonOf(bare), { error: 'invalid-body' }) && (await fillsOf(k)).length === fillsBefore && (await pendingOf(k)).length === 1,
    'a confirm with no seen -> 422 invalid-body: nothing is booked and the row waits')

  const edited = await call(k, 'PUT', `/pending/${row.id}`, { side: 'sell', shares: 1, price: '44.00', filledOn: F(3), orderKind: 'take-profit' })
  const [saved] = await pendingOf(k)
  c.ok(edited.status === 204 && saved.label === 'not-expected' && saved.orderKind === 'take-profit' && saved.bookKind === 'take-profit', 'PUT { orderKind: take-profit } -> 204: the row is still not expected and books as a take-profit')
  const before = await k.detail()
  const confirmed = await call(k, 'POST', `/pending/${row.id}/confirm`, { seen: seenOf(saved) })
  const confirmedBody = await jsonOf(confirmed)
  const [sold] = await fillsOf(k)
  const after = await k.detail()
  const day3After = after.plan.assumedDays.find((d: any) => d.date === F(3))
  c.ok(confirmed.status === 201 && sold.id === confirmedBody.fillId && sold.source === 'capture' && sold.side === 'sell' && sold.orderKind === 'take-profit' && sold.shares === 1 && sold.filledOn === F(3)
    && day3After.open === true && filledKinds(day3After).join() === 'main,average' && rowOf(day3After, 'take-profit').outcome === 'booked' && after.pendingCount === 1 && after.books.shares === before.books.shares - 1
    && (await marksOf(k)).join() === `${F(1)} assumed,${F(2)} manual`,
  `the confirm books it as a take-profit fill: day 3 stays assumed for its two buys (its take-profit reads booked), and the sale counts once (${before.books.shares} -> ${after.books.shares} sh)`)
}
