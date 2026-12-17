/** The screenshot half of the G5 fills step (see e2e-ib-fills.ts): a day settled by hand, the Undo that resends, a saved order kind. */
import { jsonOf } from './e2e-ctx'
import { filledKinds, morning, rowOf, usd } from './e2e-ib-assumed-kit'
import { at, call, fillsOf, marksOf, pendingOf, pressRow, upload, viewOf } from './e2e-ib-capture-kit'
import { cycle1, eve, F, FV, lf, mark, NOTHING } from './e2e-ib-fills-kit'
import { asReplacement, dayBlock, normalOrders, ordersMessage } from './e2e-ib-fills-msg'
import type { IbKit } from './e2e-ib-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkFillsRows(k: IbKit): Promise<void> {
  await handBooked(k)
  await savedKind(k)
}

// ---- 3. a day settled by hand: the view lists its screenshot row beside the booked fill; the Undo of the settle resends ------------------------------------------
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
  const morning3 = ordersMessage({ ...spec, fills: ledger, blocks: [block2], orders: plan3 })
  const day3 = await morning(k, F(3))
  k.clock(F(3), '10:00')
  c.ok(day3.counts.sent === 1 && same(day3.msgs, [morning3]), 'day 3: one message, whole: day 2 explained as assumed (the main row and the average row filled at 40.00, the take-profit uncertain)')
  c.ok(filledKinds((await k.detail()).plan.assumedDays.find((d: any) => d.date === F(2))).join() === 'main,average', 'the run page assumes the same two fills for day 2')
  const events = await upload(k, [{ side: 'buy', ticker: FV, shares: average.shares, price: '40.00', date: F(2), orderPrice: at(average.price) }], 'ibfv-day-2')
  c.ok(events.length === 1 && events[0].outcome.waiting === 1 && events[0].outcome.labels['as-expected'] === 1, `a screenshot of the average fill of day 2: one row waits, as expected: ${JSON.stringify(events)}`)

  // Booking only the main row changes the position the day's orders were made on: the new orders replace the sent ones.
  const without = ledger.filter((f) => f !== avgFill)
  const mainOnly = ordersMessage({ ...spec, fills: without, replace: true, orders: normalOrders(cycle1, without, F(3)) })
  const hand = { fills: [{ side: 'buy', shares: main.shares, price: '40.00', orderKind: 'main' }] }
  const sentBook = mark(k)
  const booked = await call(k, 'PUT', `/assumed/${F(2)}`, hand)
  const bookedBody = await jsonOf(booked)
  const [row] = await pendingOf(k)
  c.ok(booked.status === 201 && same({ ...bookedBody, ids: bookedBody.ids.length }, { ids: 1, resent: true, delivered: true }) && same(sentBook(), { web: [mainOnly], job: [] })
    && (await marksOf(k)).join() === `${F(1)} assumed,${F(2)} manual` && row.label === 'as-expected' && row.order.kind === 'average',
  '"Edit and book" for day 2 with only the main row -> 201 with resent true: one message, whole, the orders on the three shares replacing the sent ones; the day is marked manual, and the waiting row is still as expected')

  // The Undo of that settle puts the assumption back: the morning's orders are sent again, saying they replace the earlier ones.
  const settle = (await k.detail()).lastSettle
  const backMsg = ordersMessage({ ...spec, fills: ledger, blocks: [block2], replace: true, orders: plan3 })
  const sentUndo = mark(k)
  const undone = await call(k, 'DELETE', `/settles/${settle.id}`)
  const [rowBack] = await pendingOf(k)
  const detail = await k.detail()
  c.ok(settle.how === 'manual' && settle.undoable === true && undone.status === 200 && same(await jsonOf(undone), { days: [F(2)], fills: 1, resent: true, delivered: true })
    && backMsg === asReplacement(morning3) && same(sentUndo(), { web: [backMsg], job: [] }) && (await fillsOf(k)).length === 1 && (await marksOf(k)).join() === `${F(1)} assumed`
    && detail.pendingCount === 1 && rowBack.label === 'as-expected' && detail.sent === 'same',
  `the Undo of "Edit and book" -> 200 { days: [${F(2)}], fills: 1, resent: true }: one message, whole, the morning's orders with the line that says they replace the earlier ones (${F(2)} is assumed again)`)

  const sentAgain = mark(k)
  const again = await call(k, 'PUT', `/assumed/${F(2)}`, hand)
  const againBody = await jsonOf(again)
  c.ok(again.status === 201 && same({ ...againBody, ids: againBody.ids.length }, { ids: 1, resent: true, delivered: true }) && same(sentAgain(), { web: [mainOnly], job: [] }) && (await marksOf(k)).join() === `${F(1)} assumed,${F(2)} manual`,
    '"Edit and book" again -> 201 with resent true: the same replacing message as before')

  // Reading the view books nothing and sends nothing. The waiting row and the main fill booked by hand look alike, but the fill is no fill the owner typed (it has a
  // settle record) and has no order price, so they stay apart: the row is `new` and hand only `marked`, the fill is `booked-only`.
  const sentView = mark(k)
  const lines = (await viewOf(k)).find((g) => g.day === F(2))?.lines ?? []
  c.ok(same(lines.map((l) => [l.kind, l.left?.key ?? null, l.right?.key ?? null]), [['new', `L${row.id}`, null], ['booked-only', null, `R${(await fillsOf(k))[0]!.id}`]])
    && lines[0]!.left!.handOnly === 'marked' && lines[0]!.left!.disabled === null && (await pendingOf(k)).length === 1 && same(sentView(), NOTHING),
  `the view of day 2 shows the waiting row new and hand only marked beside the main fill booked by hand (booked-only), and sends nothing: ${JSON.stringify(lines.map((l) => [l.kind, l.left?.handOnly, l.left?.disabled]))}`)

  // A hand tick and a press book the average fill: the position is the assumed one again, and the day is settled by fills, with no assumed block.
  const settled = ordersMessage({ ...spec, fills: ledger, replace: true, orders: plan3 })
  const sentConfirm = mark(k)
  const confirmed = await pressRow(k, row.id)
  const confirmedBody = await jsonOf(confirmed)
  const [fill] = await fillsOf(k)
  c.ok(confirmed.status === 200 && same(confirmedBody.days.map((d: any) => [d.day, d.status, d.booked, d.cleared]), [[F(2), 'done', 1, 0]]) && confirmedBody.resent === true && confirmedBody.delivered === true && same(sentConfirm(), { web: [settled], job: [] })
    && fill.source === 'capture' && fill.orderKind === 'average' && fill.filledOn === F(2) && fill.shares === average.shares && String(fill.price) === '400000' && (await pendingOf(k)).length === 0,
  'a hand tick and a press book it -> done with resent true: a capture fill of kind average dated day 2, and one message, whole, the orders without the assumed block')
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
  const replaced = ordersMessage({ ...spec, fills: ledger, replace: true, blocks: [block3('booked')], orders: normalOrders(cycle1, ledger, F(4)) })
  const sentConfirm = mark(k)
  const confirmed = await pressRow(k, row.id)
  const confirmedBody = await jsonOf(confirmed)
  const [sold] = await fillsOf(k)
  const after = await k.detail()
  const day3After = after.plan.assumedDays.find((d: any) => d.date === F(3))
  c.ok(confirmed.status === 200 && same(confirmedBody.days.map((d: any) => [d.day, d.status, d.booked]), [[F(3), 'done', 1]]) && confirmedBody.resent === true && confirmedBody.delivered === true && same(sentConfirm(), { web: [replaced], job: [] })
    && sold.source === 'capture' && sold.side === 'sell' && sold.orderKind === 'take-profit' && sold.shares === 1 && sold.filledOn === F(3) && sold.dayPart === 'before-close'
    && day3After.open === true && filledKinds(day3After).join() === 'main,average' && rowOf(day3After, 'take-profit').outcome === 'booked' && after.pendingCount === 1 && after.books.shares === before.books.shares - 1
    && (await marksOf(k)).join() === `${F(1)} assumed,${F(2)} manual`,
  `a press books it as a take-profit fill -> done with resent true: one message, whole, with day 3's take-profit read as booked; day 3 stays assumed for its two buys, and the sale counts once (${before.books.shares} -> ${after.books.shares} sh)`)
}
