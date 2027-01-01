/** The screenshot half of the G5 fills step (see e2e-ib-fills.ts): a day settled by hand and its Undo, a saved order kind. */
import { jsonOf } from './e2e-ctx'
import { filledKinds, morning, rowOf, usd } from './e2e-ib-assumed-kit'
import { at, call, fillsOf, marksOf, pendingOf, pressRow, upload, viewOf } from './e2e-ib-capture-kit'
import { booksChanged, kindsOf, linesText, partsText } from './e2e-ib-day-kit'
import { cycle1, eve, F, FV, lf, mark, NOTHING } from './e2e-ib-fills-kit'
import { dayBlock, normalOrders, ordersMessage } from './e2e-ib-fills-msg'
import type { IbKit } from './e2e-ib-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkFillsRows(k: IbKit): Promise<void> {
  await handBooked(k)
  await savedKind(k)
}

// ---- 3. a day settled by hand: the view lists its screenshot row beside the booked fill; the Undo of the settle puts the assumption back ------------------------
async function handBooked(k: IbKit): Promise<void> {
  const { c } = k
  const ref = '$40.00'
  await eve(k, F(2))
  const plan2 = normalOrders(cycle1, k.ledger.fills, F(2))
  const [main, average] = plan2 as [typeof plan2[0], typeof plan2[0]]
  lf(k, 'buy', main.shares, '40.00', F(2))
  const avgFill = lf(k, 'buy', average.shares, '40.00', F(2))
  const ledger = k.ledger.fills
  const block2 = dayBlock(F(2), '40.00', plan2, { main: usd('40.00'), average: usd('40.00'), 'take-profit': 'uncertain' })
  const plan3 = normalOrders(cycle1, ledger, F(3))
  const spec = { date: F(3), cycle: 1, params: cycle1, last: ref, ref }
  const day3 = await morning(k, F(3))
  k.clock(F(3), '10:00')
  c.ok(day3.counts.sent === 1 && same(day3.msgs, [ordersMessage({ ...spec, fills: ledger, blocks: [block2], orders: plan3 })]), 'day 3: one message, whole: day 2 explained as assumed (the main row and the average row filled at 40.00, the take-profit uncertain)')
  const parts3 = await partsText(k, F(3))
  c.ok(filledKinds((await k.detail()).plan.assumedDays.find((d: any) => d.date === F(2))).join() === 'main,average', 'the run page assumes the same two fills for day 2')
  const events = await upload(k, [{ side: 'buy', ticker: FV, shares: average.shares, price: '40.00', date: F(2), orderPrice: at(average.price) }], 'ibfv-day-2')
  c.ok(events.length === 1 && events[0].outcome.waiting === 1 && events[0].outcome.labels['as-expected'] === 1, `a screenshot of the average fill of day 2: one row waits, as expected: ${JSON.stringify(events)}`)

  // Booking only the main row changes the position the day's orders were made on: they stand as sent and the owner is told once.
  const without = ledger.filter((f) => f !== avgFill)
  const mainOnly = linesText(normalOrders(cycle1, without, F(3)))
  const hand = { fills: [{ side: 'buy', shares: main.shares, price: '40.00', orderKind: 'main' }] }
  const sentBook = mark(k)
  const booked = await call(k, 'PUT', `/assumed/${F(2)}`, hand)
  const bookedBody = await jsonOf(booked)
  const [row] = await pendingOf(k)
  const onThree = await k.detail()
  c.ok(booked.status === 201 && same({ ...bookedBody, ids: bookedBody.ids.length }, { ids: 1, orders: 'differ' }) && same(sentBook(), { web: [booksChanged(k, F(3))], job: [] })
    && (await marksOf(k)).join() === `${F(1)} assumed,${F(2)} manual` && row.label === 'as-expected' && row.order.kind === 'average'
    && (await partsText(k, F(3))) === parts3 && onThree.sent === 'differs' && linesText(onThree.plan.orders) === mainOnly && (await kindsOf(k, F(3))) === 'changed,morning',
  '"Edit and book" for day 2 with only the main row -> 201 with orders differ: the one message is the plain notice, the stored parts are as sent and the run page plans on the three shares; the day is marked manual, and the waiting row is still as expected')

  // The Undo of that settle puts the assumption back: the orders sent match the books again, and nothing is sent.
  const settle = (await k.detail()).lastSettle
  const sentUndo = mark(k)
  const undone = await call(k, 'DELETE', `/settles/${settle.id}`)
  const [rowBack] = await pendingOf(k)
  const detail = await k.detail()
  c.ok(settle.how === 'manual' && settle.undoable === true && undone.status === 200 && same(await jsonOf(undone), { days: [F(2)], fills: 1, orders: null })
    && same(sentUndo(), NOTHING) && (await fillsOf(k)).length === 1 && (await marksOf(k)).join() === `${F(1)} assumed`
    && detail.pendingCount === 1 && rowBack.label === 'as-expected' && detail.sent === 'same' && (await partsText(k, F(3))) === parts3 && linesText(detail.plan.orders) === linesText(plan3) && (await kindsOf(k, F(3))) === 'changed,morning',
  `the Undo of "Edit and book" -> 200 { days: [${F(2)}], fills: 1, orders: null }: nothing is sent, the run page's plan is the morning's orders again and the stored parts are as sent (${F(2)} is assumed again)`)

  const sentAgain = mark(k)
  const again = await call(k, 'PUT', `/assumed/${F(2)}`, hand)
  const againBody = await jsonOf(again)
  const threeAgain = await k.detail()
  c.ok(again.status === 201 && same({ ...againBody, ids: againBody.ids.length }, { ids: 1, orders: 'differ' }) && same(sentAgain(), NOTHING) && (await marksOf(k)).join() === `${F(1)} assumed,${F(2)} manual`
    && (await partsText(k, F(3))) === parts3 && threeAgain.sent === 'differs' && linesText(threeAgain.plan.orders) === mainOnly && (await kindsOf(k, F(3))) === 'changed,morning',
    '"Edit and book" again -> 201 with orders differ and no second notice: the day was told, the stored parts are as sent')

  // Reading the view books nothing and sends nothing. The waiting row and the main fill booked by hand look alike, but the fill is no fill the owner typed (it has a
  // settle record) and has no order price, so they stay apart: the row is `new` and hand only `marked`, the fill is `booked-only`.
  const sentView = mark(k)
  const lines = (await viewOf(k)).find((g) => g.day === F(2))?.lines ?? []
  c.ok(same(lines.map((l) => [l.kind, l.left?.key ?? null, l.right?.key ?? null]), [['new', `L${row.id}`, null], ['booked-only', null, `R${(await fillsOf(k))[0]!.id}`]])
    && lines[0]!.left!.handOnly === 'marked' && lines[0]!.left!.disabled === null && (await pendingOf(k)).length === 1 && same(sentView(), NOTHING),
  `the view of day 2 shows the waiting row new and hand only marked beside the main fill booked by hand (booked-only), and sends nothing: ${JSON.stringify(lines.map((l) => [l.kind, l.left?.handOnly, l.left?.disabled]))}`)

  // A hand tick and a press book the average fill: the position is the assumed one again, and the day is settled by fills, with no assumed block.
  const sentConfirm = mark(k)
  const confirmed = await pressRow(k, row.id)
  const confirmedBody = await jsonOf(confirmed)
  const [fill] = await fillsOf(k)
  const settled = await k.detail()
  c.ok(confirmed.status === 200 && same(confirmedBody.days.map((d: any) => [d.day, d.status, d.booked, d.cleared]), [[F(2), 'done', 1, 0]]) && confirmedBody.orders === null && same(sentConfirm(), NOTHING)
    && fill.source === 'capture' && fill.orderKind === 'average' && fill.filledOn === F(2) && fill.shares === average.shares && String(fill.price) === '400000' && (await pendingOf(k)).length === 0
    && settled.sent === 'same' && linesText(settled.plan.orders) === linesText(plan3) && !settled.plan.assumedDays.some((d: any) => d.date === F(2)) && (await partsText(k, F(3))) === parts3 && (await kindsOf(k, F(3))) === 'changed,morning',
  'a hand tick and a press book it -> done with orders null: a capture fill of kind average dated day 2, nothing sent, the run page has no assumed day 2 and its plan is the sent orders')
}

// ---- 4. a saved order kind -----------------------------------------------------------------------------------
async function savedKind(k: IbKit): Promise<void> {
  const { c } = k
  const ledger = k.ledger.fills
  await eve(k, F(3))
  const plan3 = normalOrders(cycle1, ledger, F(3))
  const takeProfit = plan3.find((o) => o.kind === 'take-profit')!
  lf(k, 'buy', plan3[0]!.shares, '38.00', F(3))
  lf(k, 'buy', plan3[1]!.shares, '38.00', F(3))
  const close = usd('38.00')
  const block3 = (outcome: 'uncertain' | 'booked') => dayBlock(F(3), '38.00', plan3, { main: close, average: close, 'take-profit': outcome })
  const spec = { date: F(4), cycle: 1, params: cycle1, last: '$38.00', ref: '$38.00' }
  const day4 = await morning(k, F(4))
  k.clock(F(4), '10:00')
  const parts4 = await partsText(k, F(4))
  c.ok(day4.counts.sent === 1 && same(day4.msgs, [ordersMessage({ ...spec, fills: ledger, blocks: [block3('uncertain')], orders: normalOrders(cycle1, ledger, F(4)) })]) && takeProfit.shares > 1
    && filledKinds((await k.detail()).plan.assumedDays.find((d: any) => d.date === F(3))).join() === 'main,average',
  'day 4: one message, whole: day 3 explained as assumed (the main row and the average row filled at 38.00, the take-profit uncertain, for more than one share)')
  await upload(k, [{ side: 'sell', ticker: FV, shares: 1, price: '44.00', date: F(3) }], 'ibfv-day-3')
  const [row] = await pendingOf(k)
  c.ok(row.label === 'differs' && row.order.kind === 'quarter' && row.order.shares === 1 && row.orderKind === null && row.bookKind === 'quarter',
    'a sell of 1 share for day 3 with no order price takes the free quarter sell of one share (a price that differs), and a press would book it as a quarter')

  const sentEdit = mark(k)
  const edited = await call(k, 'PUT', `/pending/${row.id}`, { side: 'sell', shares: 1, price: '44.00', filledOn: F(3), orderKind: 'take-profit' })
  const [saved] = await pendingOf(k)
  c.ok(edited.status === 204 && saved.label === 'differs' && saved.orderKind === 'take-profit' && saved.bookKind === 'take-profit' && same(sentEdit(), NOTHING),
    'PUT { orderKind: take-profit } -> 204, nothing sent: the row still differs from the quarter sell and books as a take-profit')
  const before = await k.detail()
  lf(k, 'sell', 1, '44.00', F(3), 'before-close')
  const onSale = linesText(normalOrders(cycle1, ledger, F(4)))
  const sentConfirm = mark(k)
  const confirmed = await pressRow(k, row.id)
  const confirmedBody = await jsonOf(confirmed)
  const [sold] = await fillsOf(k)
  const after = await k.detail()
  const day3After = after.plan.assumedDays.find((d: any) => d.date === F(3))
  c.ok(confirmed.status === 200 && same(confirmedBody.days.map((d: any) => [d.day, d.status, d.booked]), [[F(3), 'done', 1]]) && confirmedBody.orders === 'differ' && same(sentConfirm(), { web: [booksChanged(k, F(4))], job: [] })
    && (await partsText(k, F(4))) === parts4 && after.sent === 'differs' && linesText(after.plan.orders) === onSale && (await kindsOf(k, F(4))) === 'changed,morning'
    && sold.source === 'capture' && sold.side === 'sell' && sold.orderKind === 'take-profit' && sold.shares === 1 && sold.filledOn === F(3) && sold.dayPart === 'before-close'
    && day3After.open === true && filledKinds(day3After).join() === 'main,average' && rowOf(day3After, 'take-profit').outcome === 'booked' && after.pendingCount === 1 && after.books.shares === before.books.shares - 1
    && (await marksOf(k)).join() === `${F(1)} assumed,${F(2)} manual`,
  `a press books it as a take-profit fill -> done with orders differ: the one message is the plain notice, day 3's take-profit reads as booked; day 3 stays assumed for its two buys, and the sale counts once (${before.books.shares} -> ${after.books.shares} sh)`)
}
