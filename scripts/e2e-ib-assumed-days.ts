/**
 * The middle of the assumed-fills e2e (see e2e-ib-assumed.ts), days 2 to 7:
 *   4. day 2 is assumed with two fills and "Edit and book" changes one and leaves the other out, after day 2b's orders went out
 *   day 2b: those orders stay; they are judged as sent at its close, the day is settled as nothing filled and day 3's orders are on the books
 *   5. day 3's close fills nothing: the day is not pending, and "Filled as assumed" on day 5 marks it with the day after it
 *   6. a take-profit fill that sells every share, typed before the close of day 4, is refused (sale-before-close); typed after the close it settles
 *      nothing and is not counted twice
 *   7. a fill typed for day 5 replaces what day 5 assumed
 *   8. a typed sell that only an assumed buy of day 6 can carry is refused, and taken once that day is settled
 */
import type { ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { jsonOf } from './e2e-ctx'
import {
  A, A2B, AQ, AQ_NAME, bookedLine, booksOf, cycleA, evening, feeOf, figures, fill, filledKinds, filledLine, hasBlock, logOf, morning, notFilledLine, orderLine, orderLinesIn, pressButton,
  px, rowOf, sentOf, uncertainLine, usd, type Ledger, type OrderWire,
} from './e2e-ib-assumed-kit'
import { booksChanged, checkOrders, partsText } from './e2e-ib-day-kit'
import { booksOn, linesOn, type IbKit } from './e2e-ib-kit'

/** "Resend" repeats the orders as they were sent, also when the books have moved since. */
async function resendStored(k: IbKit, day: ISODate): Promise<void> {
  const { c } = k
  const [differs, parts, stored] = [(await k.detail()).sent, await partsText(k, day), await sentOf(k, day)]
  const webBefore = k.httpSent.length
  const res = await k.send('POST', `/ib/runs/${k.state.id}/resend`, {})
  const after = await k.detail()
  const resent = await logOf(k, day, 'resend')
  c.ok(differs === 'differs' && res.status === 200 && (await jsonOf(res)).sent === true && after.sent === 'differs' && (await partsText(k, day)) === parts
    && resent.length === 1 && JSON.stringify(resent[0].orders) === JSON.stringify(stored) && k.httpSent.length === webBefore + 1
    && orderLinesIn(k.httpSent.at(-1)!).join('\n') === stored.map(orderLine).join('\n'),
  `the orders sent on ${day} differ from the plan; POST /resend sends those again, as stored, and logs a resend row`)
}

export async function checkAssumedDays(k: IbKit, ledger: Ledger): Promise<void> {
  await editAndBook(k, ledger)
  await dayOnOldOrders(k, ledger)
  await dayWithNothing(k, ledger)
  await typedTakeProfit(k, ledger)
  await typedFillForAssumedDay(k, ledger)
  await refusedSell(k, ledger)
}

// ---- 4. day 2: the main row and the average row fill at the close; "Edit and book" ---------------------------------------------------------
async function editAndBook(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  const id = k.state.id
  k.clock(A(2), '10:00')
  const sent2 = await sentOf(k, A(2))
  const [main, average, , takeProfit] = sent2 as [OrderWire, OrderWire, OrderWire, OrderWire]
  // Close 40.00: the main row (about 45.5) and the average row (40.00) are at or above it and fill; the ladder row (33.30) is under it. The
  // take-profit is 46.00 and the high 40.40: uncertain.
  c.ok(main.kind === 'main' && average.kind === 'average' && average.price === usd('40.00').toString() && takeProfit.kind === 'take-profit' && takeProfit.type === 'limit'
    && BigInt(main.price!) >= usd('40.00') && BigInt(takeProfit.price!) > usd('40.40'), `day 2 sent: ${sent2.map((o) => `${o.kind} ${o.shares}@${px(BigInt(o.price!))}`).join(', ')}`)
  await evening(k, A(2))
  const assumed2 = (await k.detail()).plan.assumedDays[0]
  c.ok(assumed2.date === A(2) && filledKinds(assumed2).join() === 'main,average' && rowOf(assumed2, 'take-profit').outcome === 'uncertain' && rowOf(assumed2, 'ladder').outcome === 'not-filled',
    'day 2 assumes two fills (the main row and the average row at 40.00), the take-profit uncertain and the ladder row not filled')
  const withDay2 = [...ledger, fill('buy', main.shares, '40.00', A(2)), fill('buy', average.shares, '40.00', A(2))]
  await figures(k, 'with day 2 assumed', withDay2)

  const day2b = await morning(k, A2B)
  const block = [
    t('ib-assumed-day', 'en', { date: A(2), close: px(usd('40.00')) }), filledLine(main, usd('40.00')), filledLine(average, usd('40.00')),
    uncertainLine(takeProfit), notFilledLine(1), t('ib-assumed-days-how', 'en'),
  ]
  c.ok(day2b.msgs.length === 1 && hasBlock(day2b.msgs[0]!, block), `day 2b message: two fills assumed for day 2, the take-profit uncertain:\n    ${block.join('\n    ')}`)
  const sent2b = await sentOf(k, A2B)
  c.ok(sent2b.some((o) => o.kind === 'quarter') && sent2b.filter((o) => o.kind === 'take-profit')[0]!.shares === withDay2.reduce((n, f) => n + f.shares, 0) - 1,
    'day 2b is planned on the four assumed shares: it has a quarter sell')

  // "Edit and book": the main row at another price, the average row left out. The day's orders went out at 04:30 and stay as sent.
  k.clock(A2B, '04:40')
  const [httpBefore, textsBefore, parts2b] = [k.httpSent.length, k.texts().length, await partsText(k, A2B)]
  const edited = await k.send('PUT', `/ib/runs/${id}/assumed/${A(2)}`, { fills: [{ side: 'buy', shares: main.shares, price: '39.50', orderKind: 'main' }] })
  const editedBody = await jsonOf(edited)
  const { ids } = editedBody
  ledger.push(fill('buy', main.shares, '39.50', A(2)))
  const stored = ((await k.get(`/ib/runs/${id}/fills`)) as any[]).find((f) => f.id === ids[0])
  const marks = await k.repos.ibSettledDayRepo.listForRun(id)
  c.ok(edited.status === 201 && ids.length === 1 && stored.source === 'manual' && stored.orderKind === 'main' && stored.orderPrice === null && stored.filledOn === A(2)
    && String(stored.price) === usd('39.50').toString() && stored.fee === feeOf(usd('39.50'), main.shares), `PUT /assumed/${A(2)} -> 201: one manual fill at 39.50 is stored`)
  c.ok(marks.map((m) => `${m.tradeDate} ${m.how}`).join() === `${A(1)} assumed,${A(2)} manual`, 'and day 2 is marked manual')
  const after = await figures(k, 'after Edit and book', ledger)
  c.ok(after.pendingCount === 0 && after.plan.assumedDays.length === 0 && after.plan.orders.every((o: OrderWire) => o.kind !== 'quarter'),
    'pendingCount drops to 0, and the plan on the booked fill has no quarter sell')
  // The plan differs from the orders sent that morning: the web settle tells it once and sends no orders, and the parts stay.
  const told = k.httpSent.slice(httpBefore)
  c.ok(editedBody.orders === 'differ' && JSON.stringify(told) === JSON.stringify([booksChanged(k, A2B)]) && k.texts().length === textsBefore && (await logOf(k, A2B, 'resend')).length === 0
    && (await partsText(k, A2B)) === parts2b && after.sent === 'differs', `the web settle answers orders differ and sends one plain notice, no orders: ${told.join(' | ')}`)
}

// The close of the day whose orders stand on the old books: they are judged as sent. The owner's broker shows nothing filled, and the next
// morning's orders are on the books.
async function dayOnOldOrders(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await evening(k, A2B)
  const old = await figures(k, 'before the old orders are settled', [...ledger, fill('sell', 1, '45.30', A2B)])
  c.ok(filledKinds(old.plan.assumedDays.find((x: any) => x.date === A2B)).join() === 'quarter', 'the orders as sent are judged: their quarter sell, which the books no longer give, fills at the close')
  await k.settle(A2B)
  await figures(k, 'with nothing filled that day', ledger)
  const next = await morning(k, A(3))
  c.ok(next.counts.sent === 1 && next.msgs.length === 1, `the next morning sends one orders message: ${JSON.stringify(next.counts)}`)
  await checkOrders(k, A(3), next.msgs[0]!, linesOn(booksOn(cycleA, ledger, []), true))
}

// ---- 5. day 3: the close fills nothing ----------------------------------------------------------------------------------------------------
async function dayWithNothing(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  const id = k.state.id
  const sent3 = await sentOf(k, A(3))
  const main = sent3.find((o) => o.kind === 'main')!
  const takeProfit = sent3.find((o) => o.kind === 'take-profit')!
  // Close 45.30 is above every buy (the main row is about 45.08) and under the take-profit (about 45.81), the high 45.50 as well; three shares
  // have no quarter sell. Nothing fills and the take-profit is uncertain.
  c.ok(!sent3.some((o) => o.kind === 'quarter') && BigInt(main.price!) < usd('45.30') && BigInt(takeProfit.price!) > usd('45.50'), `day 3 sent: main ${px(BigInt(main.price!))}, take-profit ${px(BigInt(takeProfit.price!))}`)
  await evening(k, A(3))
  const d = await figures(k, 'after day 3', ledger)
  const [day3] = d.plan.assumedDays
  c.ok(d.plan.assumedDays.length === 1 && day3.date === A(3) && day3.open === false && day3.flag === null && filledKinds(day3).length === 0 && rowOf(day3, 'take-profit').outcome === 'uncertain',
    'day 3 is listed as yesterday with nothing assumed filled, and the take-profit uncertain')
  c.ok(d.pendingCount === 0, 'pendingCount does not count it')

  const day4 = await morning(k, A(4))
  const block = [
    t('ib-assumed-day-none', 'en', { date: A(3), close: px(usd('45.30')) }), uncertainLine(takeProfit), notFilledLine(sent3.length - 1), t('ib-assumed-days-how', 'en'),
  ]
  const buttons = (k.extras.at(-1)!.extra as any).reply_markup.inline_keyboard
  c.ok(hasBlock(day4.msgs[0]!, block) && buttons[0][0].callback_data === `ib:f:${id}:${A(3)}`,
    `day 4 message: day 3 with no order assumed filled, and the button still names it (ib:f:${id}:${A(3)})`)
}

// ---- 6. a take-profit fill typed before the close of day 4 ----------------------------------------------------------------------------------
async function typedTakeProfit(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  const id = k.state.id
  const sent4 = await sentOf(k, A(4))
  const main = sent4.find((o) => o.kind === 'main')!
  const takeProfit = sent4.find((o) => o.kind === 'take-profit')!
  k.clock(A(4), '10:00')
  // The take-profit sells every share before the close, which would end cycle 1 with no buy of the day yet to keep it alive: refused, nothing written.
  const tpBody = { side: 'sell', shares: takeProfit.shares, price: px(BigInt(takeProfit.price!)).slice(1), filledOn: A(4), orderKind: 'take-profit' }
  const fillsBefore = ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length
  const early = await k.send('POST', `/ib/runs/${id}/fills`, tpBody)
  const earlyBody = await jsonOf(early)
  c.ok(early.status === 422
    && JSON.stringify(earlyBody) === JSON.stringify({ error: 'ib-cycle-end-blocked', endsOn: A(5), seq: 1, days: [{ date: A(4), why: 'sale-before-close' }] }) && ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length === fillsBefore,
  'POST /fills { orderKind: take-profit } dated day 4 at 10:00 sells every share before the close -> 422 ib-cycle-end-blocked (sale-before-close), nothing written')
  // Close 45.00 is at or under the main row (about 45.08) and over the average row (about 39.83): the main row fills. The high 46.00 reaches the
  // take-profit (about 45.81), which the owner books after the close: it must not be assumed filled a second time.
  c.ok(BigInt(main.price!) >= usd('45.00') && BigInt(sent4.find((o) => o.kind === 'average')!.price!) < usd('45.00') && BigInt(takeProfit.price!) < usd('46.00'), 'day 4: the close fills the main row only, and the high reaches the take-profit')
  await evening(k, A(4))
  k.clock(A(4), '17:30')
  // The day's assumed main buy keeps the cycle alive now, so the same fill is taken.
  const typed = await k.send('POST', `/ib/runs/${id}/fills`, tpBody)
  ledger.push(fill('sell', takeProfit.shares, px(BigInt(takeProfit.price!)).slice(1), A(4)))
  const marks = await k.repos.ibSettledDayRepo.listForRun(id)
  c.ok(typed.status === 201 && !marks.some((m) => m.tradeDate === A(4)), 'the same fill typed at 17:30, after the close, -> 201, and the day is not marked')
  ledger.push(fill('buy', main.shares, '45.00', A(4)))
  const d = await figures(k, 'after day 4', ledger)
  const day4 = d.plan.assumedDays.find((x: any) => x.date === A(4))
  c.ok(day4.open === true && filledKinds(day4).join() === 'main' && rowOf(day4, 'take-profit').outcome === 'booked' && rowOf(day4, 'take-profit').fillPrice === null,
    'day 4 is assumed for its other orders and its take-profit row reads booked')
  c.ok(d.books.shares === 3 - takeProfit.shares + main.shares && d.pendingCount === 1, `the shares count the take-profit once: 3 - ${takeProfit.shares} + ${main.shares} = ${d.books.shares}; pendingCount 1`)
}

// ---- 7. a fill typed for day 5 replaces what day 5 assumed --------------------------------------------------------------------------------------
async function typedFillForAssumedDay(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  const id = k.state.id
  const day5 = await morning(k, A(5))
  const sent4 = await sentOf(k, A(4))
  // Day 3 is neither open nor the day before the order day any more, so the message no longer lists it; the button still reaches it.
  const block = [
    t('ib-assumed-day', 'en', { date: A(4), close: px(usd('45.00')) }), filledLine(sent4.find((o) => o.kind === 'main')!, usd('45.00')), bookedLine(sent4.find((o) => o.kind === 'take-profit')!),
    notFilledLine(sent4.length - 2), t('ib-assumed-days-how', 'en'),
  ]
  const button = (k.extras.at(-1)!.extra as any).reply_markup.inline_keyboard[0][0].callback_data
  c.ok(hasBlock(day5.msgs[0]!, block) && button === `ib:f:${id}:${A(4)}`, `day 5 message: the block of day 4, its take-profit read as booked; the button names it (${button})`)

  // One press settles both days: day 3 with a mark only, day 4 with its main row.
  const bot = pressButton(k)
  const before = await k.detail()
  await bot.press('chat-1', button)
  const items = [t('ib-settled-item-none', 'en', { date: A(3) }), t('ib-settled-item-one', 'en', { date: A(4) })].join(', ')
  const marks = await k.repos.ibSettledDayRepo.listForRun(id)
  const after = await k.detail()
  c.ok(bot.sends.length === 1 && bot.sends[0]!.text === t('ib-settled', 'en', { name: AQ_NAME, ticker: AQ, list: items }), `"Filled as assumed" on day 5 settles both days: ${bot.sends[0]?.text}`)
  c.ok(marks.filter((m) => m.how === 'assumed').map((m) => m.tradeDate).join() === [A(1), A(3), A(4)].join() && ((await k.get(`/ib/runs/${id}/fills`)) as any[]).filter((f) => f.source === 'assumed').length === 2
    && JSON.stringify(after.books) === JSON.stringify(before.books), 'day 3 is marked with no fill (how assumed), day 4 is booked, and no figure moved')

  // Day 5: the main row and the average row fill at the close 44.00 (the average row is the floor of 45.00).
  const sent5 = await sentOf(k, A(5))
  await evening(k, A(5))
  const assumed5 = (await k.detail()).plan.assumedDays.find((x: any) => x.date === A(5))
  c.ok(filledKinds(assumed5).join() === 'main,average' && sent5.find((o) => o.kind === 'average')!.price === usd('45.00').toString(), 'day 5 assumes two fills, the main row and the average row')
  const day6 = await morning(k, A(6))
  k.clock(A(6), '10:00')
  const [parts6, webBefore] = [await partsText(k, A(6)), k.httpSent.length]
  const warn = (await k.detail()).warnDays.find((w: any) => w.date === A(5))
  c.ok(day6.msgs.length === 1 && warn?.assumedFills === 2, 'before the typed fill the run page says that day 5 counts 2 assumed fills')
  const typed = await k.send('POST', `/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '44.10', filledOn: A(5) })
  ledger.push(fill('buy', 1, '44.10', A(5)))
  c.ok(JSON.stringify(k.httpSent.slice(webBefore)) === JSON.stringify([booksChanged(k, A(6))]) && (await partsText(k, A(6))) === parts6 && (await k.detail()).sent === 'differs',
    `the typed fill changes the books under day 6's orders: one plain notice, no orders, the parts unchanged: ${k.httpSent.slice(webBefore).join(' | ')}`)
  const d = await figures(k, 'after the fill typed for day 5', ledger)
  c.ok(typed.status === 201 && !(await k.repos.ibSettledDayRepo.listForRun(id)).some((m) => m.tradeDate === A(5)) && !d.plan.assumedDays.some((x: any) => x.date === A(5)) && d.pendingCount === 0,
    'POST /fills dated day 5 -> 201: no mark; the day is settled by the fill, its assumed fills stop counting and nothing is pending')

  // The fill is the only thing that settles the day: deleting it brings the day's assumed fills back.
  const typedId = (await jsonOf(typed)).id
  const deleted = await k.send('DELETE', `/ib/runs/${id}/fills/${typedId}`)
  const assumedAgain = ledger.slice(0, -1)
  for (const r of assumed5.rows.filter((x: any) => x.outcome === 'filled')) assumedAgain.push(fill('buy', r.shares, px(BigInt(r.fillPrice)).slice(1), A(5)))
  const back = await figures(k, 'after the typed fill of day 5 is deleted', assumedAgain)
  c.ok(deleted.status === 204 && filledKinds(back.plan.assumedDays.find((x: any) => x.date === A(5))).join() === 'main,average' && back.pendingCount === 1,
    'DELETE of that fill -> 204: day 5 is assumed again with its two fills and one day is pending')
  const retyped = await k.send('POST', `/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '44.10', filledOn: A(5) })
  await figures(k, 'after the fill of day 5 is typed again', ledger)
  c.ok(retyped.status === 201 && k.httpSent.length === webBefore + 1, 'the fill is typed again: day 5 is settled by it as before, and the notice is not repeated')
  await resendStored(k, A(6))
}

// ---- 8. a sell that only day 6's assumed buys can carry -------------------------------------------------------------------------------------------
async function refusedSell(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  const id = k.state.id
  await evening(k, A(6))
  const assumed6 = (await k.detail()).plan.assumedDays.find((x: any) => x.date === A(6))
  const bought = assumed6.rows.filter((r: any) => r.outcome === 'filled')
  c.ok(filledKinds(assumed6).join() === 'main,average', 'day 6: the close 43.00 fills the main row and the average row')
  const day7 = await morning(k, A(7))
  await checkOrders(k, A(7), day7.msgs[0]!, linesOn(booksOn(cycleA, [...ledger, ...bought.map((r: any) => fill('buy', r.shares, px(BigInt(r.fillPrice)).slice(1), A(6)))], []), true))
  k.clock(A(7), '10:00')
  const booked = booksOf(ledger).shares
  const assumedBuys = bought.reduce((n: number, r: any) => n + r.shares, 0)
  const sell = { side: 'sell', shares: booked + 1, price: '44.50', filledOn: A(7) }
  const fillsBefore = ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length
  const refused = await k.send('POST', `/ib/runs/${id}/fills`, sell)
  c.ok(assumedBuys >= 2 && refused.status === 422 && (await jsonOf(refused)).error === 'ib-settle-first' && ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length === fillsBefore
    && !(await k.repos.ibSettledDayRepo.listForRun(id)).some((m) => m.tradeDate === A(7)),
  `a sell of ${sell.shares} sh against ${booked} booked (day 6 assumes ${assumedBuys} more) -> 422 ib-settle-first, nothing stored and day 7 not marked`)

  const settled = await k.send('POST', `/ib/runs/${id}/assumed`, { through: A(6) })
  const body = await jsonOf(settled)
  ledger.push(...bought.map((r: any) => fill('buy', r.shares, px(BigInt(r.fillPrice)).slice(1), A(6))))
  c.ok(settled.status === 200 && JSON.stringify(body.days) === JSON.stringify([{ date: A(6), fills: 2 }]) && body.left.length === 0 && body.fillIds.length === 2, `POST /assumed { through: ${A(6)} } -> 200: day 6 booked as assumed (2 fills)`)
  const taken = await k.send('POST', `/ib/runs/${id}/fills`, sell)
  ledger.push(fill('sell', sell.shares, '44.50', A(7)))
  c.ok(taken.status === 201 && !(await k.repos.ibSettledDayRepo.listForRun(id)).some((m) => m.tradeDate === A(7)), 'the same sell is taken now: 201, and it settles day 7 with no mark')
  await figures(k, 'after the sell', ledger, ledger.filter((f) => f.filledOn < A(7)))
}
