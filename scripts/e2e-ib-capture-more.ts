/** The rest of the IB screenshot-intake e2e (see e2e-ib-capture.ts), days 4 to 9: already booked rows, a sell from a screenshot, Telegram, a shared ticker, a typed fill. */
import { t } from '../packages/telegram/src/i18n'
import { jsonOf } from './e2e-ctx'
import { evening, filledKinds, logOf, morning, rowOf, usd } from './e2e-ib-assumed-kit'
import { booksChanged, checkOrders, partsText } from './e2e-ib-day-kit'
import {
  CP, CP_NAME, NO_LABELS, P, at, books, call, cycleP, feeOf, fill, fillsOf, followsRows, marksOf, newestSent, outcomeOf, pendingOf, pressExpected, pressRow, readFill, upload, viewOf, type Ledger,
} from './e2e-ib-capture-kit'
import { checkCaptureTotals } from './e2e-ib-capture-total'
import { booksOn, linesOn, type IbKit } from './e2e-ib-kit'

export async function checkCaptureDays(k: IbKit, ledger: Ledger): Promise<void> {
  await alreadyBooked(k, ledger)
  await sellFromScreenshot(k, ledger)
  await rowsHoldNothing(k, ledger)
  await telegramPhotos(k, ledger)
  await sharedTicker(k)
  await typedWhileWaiting(k, ledger)
  await checkCaptureTotals(k, ledger)
}

/** The main row and the average row of `day` as the log holds them: both fill at the close, one share each or more. Their fills join the ledger. */
async function mainAndAverage(k: IbKit, ledger: Ledger, day: ReturnType<typeof P>, close: string) {
  const sent = await newestSent(k, day)
  const [main, average] = sent
  k.c.ok(main!.kind === 'main' && average!.kind === 'average' && BigInt(main!.price!) >= usd(close) && BigInt(average!.price!) >= usd(close) && sent.filter((o) => o.kind === 'ladder').every((o) => BigInt(o.price!) < usd(close)),
    `${day} sent a main row at ${at(main!.price)} and an average row at ${at(average!.price)}, both at or over the close ${close}; its ladder rows are under it`)
  ledger.push(fill('buy', main!.shares, close, day), fill('buy', average!.shares, close, day))
  return { sent, main: main!, average: average! }
}

const bookedShares = (fills: any[]): number => fills.reduce((n, f) => n + (f.side === 'buy' ? f.shares : -f.shares), 0)

// ---- 5b. rows wait while their day is booked with "Filled as assumed" --------------------------------------------------------------------------
async function alreadyBooked(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  const day4 = await morning(k, P(4))
  k.clock(P(4), '10:00')
  // Day 3 closed at 38.00 / 38.40: the main row and the average row (about 38.66) fill at the close, the ladder row (33.30) does not, the sells are over the high.
  const { main, average } = await mainAndAverage(k, ledger, P(3), '38.00')
  const before = await books(k, 'day 3 is assumed filled', ledger)
  // Day 3's orders stayed as sent before the ladder fill; day 4's are on the books.
  await checkOrders(k, P(4), day4.msgs[0]!, linesOn(booksOn(cycleP, ledger, []), true))
  const events = await upload(k, [readFill(main, P(3), '38.00'), readFill(average, P(3), '38.00')], 'ibcp-day-3')
  c.ok(JSON.stringify(events) === outcomeOf(k, { waiting: 2, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'as-expected': 2 } }), `upload for day 3 -> 2 waiting, both as expected: ${JSON.stringify(events)}`)
  const waiting = await pendingOf(k)
  c.ok(waiting.every((r) => r.label === 'as-expected' && r.dupPrice === null), 'both rows are as expected and unmarked')

  const fillsBefore = (await fillsOf(k)).length
  const pressed = await call(k, 'POST', '/assumed', { through: P(3) })
  const body = await jsonOf(pressed)
  c.ok(pressed.status === 200 && JSON.stringify(body.days) === JSON.stringify([{ date: P(3), fills: 2 }]) && body.orders === null && (await fillsOf(k)).length === fillsBefore + 2,
    `"Filled as assumed" for day 3 books its two fills: ${JSON.stringify(body)}`)
  const now = await pendingOf(k)
  // The booked assumed fills carry the orders' prices, so each waiting row equals a booked fill and answers an order that has a fill: already booked, and shown as a possible duplicate.
  // The view pairs each row with the booked fill it equals (a `same` line, greyed), so the press has nothing to tick: the label alone, with no mark, is covered by the unit tests (ib-pending-confirm-booked).
  c.ok(now.length === 2 && now.every((r) => r.label === 'already-booked' && r.dupPrice !== null && r.order !== null) && now.map((r) => r.order.kind).sort().join() === 'average,main',
    `the rows turn already booked, each naming the order its fill answers, and are marked as possible duplicates: ${JSON.stringify(now.map((r) => [r.label, r.dupPrice]))}`)
  c.ok((await k.repos.ibPendingRepo.listForRun(k.state.id, 'pending')).every((r) => r.dupPrice === null), 'the stored rows carry no mark: the view works it out again')
  const paired = (await viewOf(k)).flatMap((g) => g.lines).filter((l) => l.left?.key.startsWith('L'))
  c.ok(paired.length === 2 && paired.every((l) => l.kind === 'same' && l.right !== null && l.left!.disabled === 'same'), `the view pairs both rows with their booked fills: same lines, greyed: ${JSON.stringify(paired.map((l) => [l.kind, l.left!.disabled]))}`)
  const all = await pressExpected(k)
  const allBody = await jsonOf(all)
  c.ok(all.status === 200 && JSON.stringify(allBody) === JSON.stringify({ days: [], ask: null, orders: null }), `Confirm checked has no row to tick and books none of them: ${JSON.stringify(allBody)}`)
  c.ok((await fillsOf(k)).length === fillsBefore + 2 && JSON.stringify((await k.detail()).books) === JSON.stringify(before.books), 'no fill was added and the books are unchanged')
  for (const r of now) c.ok((await call(k, 'POST', `/pending/${r.id}/reject`)).status === 204, `reject row ${r.id} -> 204`)
  await followsRows(k, 'after the rows were rejected', 0)
  await evening(k, P(4))
}

// ---- 8 and 9. a sell from a screenshot: the earlier day's assumed buys carry it; a row for the take-profit order ----------------------------
async function sellFromScreenshot(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  // Days 4 and 5 stay assumed (the main row and the average row fill at the close 38.00 / 38.40, as on day 3).
  await morning(k, P(5))
  await mainAndAverage(k, ledger, P(4), '38.00')
  await evening(k, P(5))
  await morning(k, P(6))
  await mainAndAverage(k, ledger, P(5), '38.00')
  await evening(k, P(6))
  await morning(k, P(7))
  k.clock(P(7), '10:00')

  // Day 6 closed at 40.50 / 45.00: under the main row (about 41.6) and over the average row (about 38.4), so the main row fills; the high reaches the
  // take-profit (about 44.1), a limit sell that then fills at its own price; the quarter sell is a LOC sell at the star price, over the close.
  const sent6 = await newestSent(k, P(6))
  const main = sent6.find((o) => o.kind === 'main')!
  const average = sent6.find((o) => o.kind === 'average')!
  const quarter = sent6.find((o) => o.kind === 'quarter')!
  const takeProfit = sent6.find((o) => o.kind === 'take-profit')!
  c.ok(BigInt(main.price!) >= usd('40.50') && BigInt(average.price!) < usd('40.50') && BigInt(quarter.price!) > usd('40.50') && BigInt(takeProfit.price!) > usd('40.50') && BigInt(takeProfit.price!) <= usd('45.00'),
    `day 6 sent main ${at(main.price)}, average ${at(average.price)}, quarter ${at(quarter.price)}, take-profit ${at(takeProfit.price)} (${takeProfit.shares} sh)`)
  const day6 = [fill('sell', takeProfit.shares, at(takeProfit.price), P(6)), fill('buy', main.shares, '40.50', P(6))]
  const d0 = await books(k, 'days 4 to 6 are assumed', [...ledger, ...day6])
  const sentRows = d0.plan.assumedDays.find((x: any) => x.date === P(6)).rows
  c.ok(filledKinds({ rows: sentRows }).join() === 'main,take-profit', 'the close and the high make day 6 assume its main row and its take-profit filled')

  const events = await upload(k, [readFill(takeProfit, P(6), at(takeProfit.price)), readFill(main, P(6), '40.50')], 'ibcp-day-6')
  c.ok(JSON.stringify(events) === outcomeOf(k, { waiting: 2, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'as-expected': 2 } }), `upload for day 6 -> 2 waiting, both as expected: ${JSON.stringify(events)}`)
  const rows = await pendingOf(k)
  const sellRow = rows.find((r) => r.side === 'sell')
  c.ok(sellRow.label === 'as-expected' && sellRow.order.kind === 'take-profit' && sellRow.order.outcome === 'filled' && String(sellRow.order.fillPrice) === takeProfit.price,
    'the sell is as expected: the take-profit order, assumed filled at its own price')

  // The take-profit sells the position of day 6's morning: more than the booked shares, less than the booked and the assumed buys of days 4 and 5.
  const fills0 = await fillsOf(k)
  const assumedBuys = ledger.filter((f) => f.filledOn === P(4) || f.filledOn === P(5)).reduce((n, f) => n + f.shares, 0)
  c.ok(takeProfit.shares > bookedShares(fills0) && takeProfit.shares <= bookedShares(fills0) + assumedBuys, `the sell of ${takeProfit.shares} sh is over the ${bookedShares(fills0)} booked and within ${bookedShares(fills0) + assumedBuys} with days 4 and 5`)
  const refused = await pressRow(k, sellRow.id)
  const refusedDay = (await jsonOf(refused)).days[0]
  c.ok(refused.status === 200 && refusedDay.status === 'refused' && refusedDay.error === 'ib-settle-first' && (await pendingOf(k)).length === 2 && (await fillsOf(k)).length === fills0.length,
    'a press of the sell alone -> day 6 refused with ib-settle-first: the row still waits and nothing is booked')

  // Confirm checked writes a day whole or not at all: the sell is refused, so the main row of the same day is not booked alone (it would settle day 6 and
  // drop the assumed take-profit sell, which is what the sell needs the earlier days' buys for).
  const beforeAll = await books(k, 'before Confirm checked (days 4 to 6 assumed)', [...ledger, ...day6])
  const refusedAll = await pressExpected(k)
  const refusedBody = await jsonOf(refusedAll)
  const mainRow = rows.find((r) => r.side === 'buy')
  const [sellKey, mainKey] = [`L${sellRow.id}`, `L${mainRow.id}`]
  c.ok(refusedAll.status === 200 && JSON.stringify(refusedBody) === JSON.stringify({
    days: [{
      day: P(6), groups: [P(6)], booked: 0, deleted: 0, cleared: 0, applied: 0, settled: 0, status: 'refused',
      refused: [{ key: sellKey, error: 'ib-settle-first' }, { key: mainKey, error: 'pending-day-held', by: sellKey }], error: 'ib-settle-first',
    }], ask: null, orders: null,
  }), `Confirm checked -> day 6 is refused: the sell with ib-settle-first and the main row of its day with pending-day-held (by the sell), nothing is booked: ${JSON.stringify(refusedBody)}`)
  const afterAll = await books(k, 'after the refused Confirm checked', [...ledger, ...day6])
  c.ok((await fillsOf(k)).length === fills0.length && (await pendingOf(k)).length === 2 && JSON.stringify(afterAll.books) === JSON.stringify(beforeAll.books) && afterAll.plan.assumedDays.some((x: any) => x.date === P(6)),
    'no fill was added, both rows wait, the books are the same and day 6 is still assumed')

  const settled = await call(k, 'POST', '/assumed', { through: P(5) })
  const settledBody = await jsonOf(settled)
  c.ok(settled.status === 200 && settledBody.days.map((x: any) => x.date).join() === `${P(4)},${P(5)}` && settledBody.orders === null, `"Filled as assumed" through day 5 books days 4 and 5: ${JSON.stringify(settledBody)}`)
  const httpBefore = k.httpSent.length
  const taken = await pressRow(k, sellRow.id)
  const takenBody = await jsonOf(taken)
  const takenDay = takenBody.days[0]
  const sold = (await fillsOf(k))[0]
  c.ok(taken.status === 200 && takenDay.status === 'done' && takenDay.booked === 1 && sold.source === 'capture' && sold.side === 'sell' && sold.orderKind === 'take-profit' && String(sold.orderPrice) === takeProfit.price
    && sold.shares === takeProfit.shares && String(sold.price) === takeProfit.price && sold.fee === feeOf(at(takeProfit.price), takeProfit.shares) && sold.filledOn === P(6),
  `the same press is taken now: a capture fill of kind take-profit, ${sold.shares} sh at ${at(sold.price)}`)

  // 9. The take-profit fill stands in for the take-profit order only: day 6 stays assumed for its main row, and the sell is counted once.
  ledger.push(...day6)
  const after = await books(k, 'after the take-profit fill', ledger)
  const six = after.plan.assumedDays.find((x: any) => x.date === P(6))
  c.ok(six?.open === true && rowOf(six, 'main').outcome === 'filled' && rowOf(six, 'take-profit').outcome === 'booked' && after.pendingCount === 1
    && (await marksOf(k)).join() === [P(1), P(3), P(4), P(5)].map((d) => `${d} assumed`).join(), 'day 6 is still assumed for its main row, its take-profit reads booked, and day 6 has no mark')
  c.ok(takenBody.orders === null && k.httpSent.length === httpBefore, 'the books did not change, so nothing was sent')
  const left = await pendingOf(k)
  c.ok(left.length === 1 && left[0].label === 'as-expected' && left[0].order.kind === 'main', 'the main row of day 6 still waits, as expected')
  await followsRows(k, 'one row waits', 1)
  await evening(k, P(7))
}

// ---- 10. a waiting row holds nothing ------------------------------------------------------------------------------------------------------------
async function rowsHoldNothing(k: IbKit, _ledger: Ledger): Promise<void> {
  const { c } = k
  const first = await morning(k, P(8))
  const waiting = await pendingOf(k)
  const detail = await k.detail()
  const logged = (await logOf(k, P(8), 'morning'))[0]
  c.ok(waiting.length === 1 && first.counts.sent === 1 && first.msgs.length === 1 && first.msgs[0]!.startsWith(t('ib-orders-head', 'en', { name: CP_NAME, ticker: CP, date: P(8), cycle: 1 })),
    `the 04:30 job sent the orders of day 8 while a row waits: ${JSON.stringify(first.counts)}`)
  c.ok(JSON.stringify(logged.orders) === JSON.stringify(detail.plan.orders) && detail.sent === 'same' && detail.plan.blocked === null && detail.waitingCount === 1, 'they are the plan of the run page, which still counts the waiting row')
}

// ---- 6. the Telegram question and a pinned photo ----------------------------------------------------------------------------------------------
async function telegramPhotos(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  const { bot } = c
  k.clock(P(8), '10:00')
  const { main, average } = await mainAndAverage(k, ledger, P(7), '38.00') // day 7 closed at 38.00 / 38.40
  const lines = (n: number, list: string[]) => [t('ib-capture-waiting', 'en', { id: k.state.id, ticker: CP, n }), t('ib-capture-labels', 'en', { list: list.join(', ') })].join('\n')
  const sentBefore = bot.msgs.length

  // An un-pinned photo is parked and asked about; the question has four buttons in two rows.
  bot.setFills([readFill(main, P(7), '38.00'), readFill(average, P(7), '38.00'), { side: 'buy', ticker: CP, shares: 2, price: '38.00', date: P(7), orderPrice: '20.00' }])
  try {
    await bot.onPhoto('chat-1', { base64: Buffer.from('ibcp-telegram').toString('base64'), mime: 'image/png' }, 'IBCP broker fills')
    const question = bot.msgs.at(-1)!
    const id = /^cs:(\d+):m$/.exec((question.extra as any)?.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data ?? '')?.[1]
    const labels = { mr: t('capture-choice-mr', 'en'), vr: t('capture-choice-vr', 'en'), ib: t('capture-choice-ib', 'en'), cancel: t('capture-choice-cancel', 'en') }
    c.ok(bot.msgs.length === sentBefore + 1 && question.text === t('capture-choice-question', 'en') && id !== undefined
      && JSON.stringify((question.extra as any).reply_markup.inline_keyboard) === JSON.stringify([
        [{ text: labels.mr, callback_data: `cs:${id}:m` }, { text: labels.vr, callback_data: `cs:${id}:v` }, { text: labels.ib, callback_data: `cs:${id}:i` }],
        [{ text: labels.cancel, callback_data: `cs:${id}:x` }],
      ]), `the question has four buttons in two rows: ${labels.mr}, ${labels.vr}, ${labels.ib} / ${labels.cancel}`)
    // The removal of the question's buttons once one is pressed happens in the bot's callback handler (packages/telegram/src/bot.ts). This script calls
    // the capture handlers directly (onPhoto, onChoice), so that handler does not run here and the removal is not faked: packages/telegram/test covers it.
    await bot.onChoice('chat-1', `cs:${id}:i`)
  } finally { bot.setFills() }
  const reply = bot.msgs.at(-1)!
  c.ok(bot.msgs.length === sentBefore + 2 && reply.text === lines(3, [t('ib-capture-label-as-expected', 'en', { n: 2 }), t('ib-capture-label-not-expected', 'en', { n: 1 })]) && reply.extra === undefined,
    `the IB button takes the photo in for the run: ${JSON.stringify(reply.text)}`)
  const rows = await pendingOf(k)
  c.ok(rows.length === 4 && rows.filter((r) => r.filledOn === P(7)).map((r) => r.label).sort().join() === 'as-expected,as-expected,not-expected', 'the run has three new waiting rows, labelled as the reply says')

  // A photo pinned to the run by its caption is taken in at once, without a question.
  bot.setFills([{ side: 'buy', ticker: CP, shares: 3, price: '38.00', date: P(7) }])
  try { await bot.onPhoto('chat-1', { base64: Buffer.from('ibcp-pinned').toString('base64'), mime: 'image/png' }, `#${k.state.id}`) } finally { bot.setFills() }
  c.ok(bot.msgs.length === sentBefore + 3 && bot.msgs.at(-1)!.text === lines(1, [t('ib-capture-label-not-expected', 'en', { n: 1 })]) && (await pendingOf(k)).length === 5,
    `a photo pinned by its caption #${k.state.id} is taken in at once, with no question: ${JSON.stringify(bot.msgs.at(-1)!.text)}`)
  await followsRows(k, 'after the Telegram photos', 5)
}

// ---- 7. a ticker shared with a Value Rebalancing run -----------------------------------------------------------------------------------------------
async function sharedTicker(k: IbKit): Promise<void> {
  const { c } = k
  const vr = await jsonOf(await k.send('POST', '/vr/runs', { name: 'E2E VR on the IB ticker', ticker: CP, cashCents: 1_000_000 }))
  const shared = await upload(k, [{ side: 'buy', ticker: CP, shares: 4, price: '38.00', date: P(7), orderPrice: '19.00' }], 'ibcp-shared', { strategy: 'ib' })
  c.ok(JSON.stringify(shared) === outcomeOf(k, { waiting: 1, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'not-expected': 1 } }) && (await k.get(`/vr/runs/${vr.id}`)).pendingCount === 0 && (await pendingOf(k)).length === 6,
    `strategy ib for a ticker held by an IB run and a VR run -> one ib-outcome, no row on the VR run: ${JSON.stringify(shared)}`)
  for (const r of await pendingOf(k)) c.ok((await call(k, 'POST', `/pending/${r.id}/reject`)).status === 204, `reject row ${r.id} (${r.label}) -> 204`)
  c.ok((await k.send('PATCH', `/vr/runs/${vr.id}`, { status: 'closed' })).status === 200, 'the VR run closes -> 200')
  await followsRows(k, 'every row rejected', 0)
  await evening(k, P(8))
}

// ---- 12. a fill typed by hand while its screenshot row waits -------------------------------------------------------------------------------------
async function typedWhileWaiting(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await morning(k, P(9))
  k.clock(P(9), '10:00')
  const sent8 = await newestSent(k, P(8))
  const main = sent8.find((o) => o.kind === 'main')!
  c.ok(BigInt(main.price!) >= usd('38.00') && sent8.some((o) => o.kind === 'average' && BigInt(o.price!) >= usd('38.00')), `day 8 sent main ${at(main.price)} and an average row, both at or over the close 38.00`)
  const events = await upload(k, [readFill(main, P(8), '38.00')], 'ibcp-day-8')
  c.ok(JSON.stringify(events) === outcomeOf(k, { waiting: 1, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, 'as-expected': 1 } }), `upload for day 8 -> 1 waiting, as expected: ${JSON.stringify(events)}`)

  // Day 8 assumed two fills (main and average); the typed main fill settles the day alone, with no order kind.
  const fillsBefore = (await fillsOf(k)).length
  const [parts9, httpBefore] = [await partsText(k, P(9)), k.httpSent.length]
  const typed = await call(k, 'POST', '/fills', { side: 'buy', shares: main.shares, price: '38.00', filledOn: P(8) })
  ledger.push(fill('buy', main.shares, '38.00', P(8)))
  const d = await books(k, 'after the typed fill (day 8 is settled by it alone)', ledger)
  c.ok(typed.status === 201 && (await fillsOf(k)).length === fillsBefore + 1 && (await fillsOf(k))[0].orderKind === null && d.waitingCount === 1, 'POST /fills -> 201: a fill with no order kind; the row still waits')
  c.ok(JSON.stringify(k.httpSent.slice(httpBefore)) === JSON.stringify([booksChanged(k, P(9))]) && (await partsText(k, P(9))) === parts9 && d.sent === 'differs',
    'the average fill of day 8 is no longer assumed, so day 9\'s orders no longer match: one plain notice, no orders, the parts unchanged')
  const [row] = await pendingOf(k)
  const [stored] = await k.repos.ibPendingRepo.listForRun(k.state.id, 'pending')
  c.ok(row.label === 'as-expected' && row.dupPrice === usd('38.00').toString() && stored!.dupPrice === null,
    `the view shows the row as a possible duplicate of the typed fill (${row.dupPrice}) although the stored row has no mark`)
  const rejectedBefore = (await k.repos.ibPendingRepo.listForRun(k.state.id, 'rejected')).length
  const all = await pressExpected(k)
  const allBody = await jsonOf(all)
  c.ok(all.status === 200 && JSON.stringify(allBody) === JSON.stringify({ days: [], ask: null, orders: null }), `Confirm checked has no row to tick, the view holds it back as marked: ${JSON.stringify(allBody)}`)
  await books(k, 'after Confirm checked', ledger)
  c.ok((await fillsOf(k)).length === fillsBefore + 1 && (await call(k, 'POST', `/pending/${row.id}/reject`)).status === 204, 'no fill was added; the row is rejected -> 204')
  c.ok((await k.repos.ibPendingRepo.listForRun(k.state.id, 'rejected')).length === rejectedBefore + 1 && (await k.repos.ibPendingRepo.listForRun(k.state.id, 'pending')).length === 0, 'it is recorded as rejected, and nothing waits')
  await followsRows(k, 'at the end of the typed fill', 0)
}
