/**
 * The last part of the assumed-fills e2e (see e2e-ib-assumed.ts), days 7 to 12:
 *   11. the dashboard values the run with the assumed fills of day 8 counted
 *   9.  days 8 and 9 assume a sell-out: day 10's first pass says the cycle looks finished (one skipped row, no hold) and the 07:00 pass counts the run
 *       failed and says nothing more, the press of "Filled as assumed" answers the warning that it ends cycle 1 (Confirm / Cancel), Confirm books it,
 *       opens cycle 2 and sends its orders, and the next pass finds the run served: idle
 *   10. in cycle 2 a typed fill leaves day 11's assumed sell without shares: the day is flagged, "Filled as assumed" leaves it, "Edit and book" settles it
 *   12. cycle 2 sells out on an assumed fill (day 12), and this time the web settles it (409 until it accepts the end): the orders of cycle 3 are
 *       sent, and day 13 is assumed
 */
import type { IbCycleParams, IbOrderKind } from '../packages/strategies/src/infinite-buying'
import { t } from '../packages/telegram/src/i18n'
import { jsonOf } from './e2e-ctx'
import {
  A, AQ, AQ_NAME, booksOf, cycleA, evening, feeOf, figures, fill, filledKinds, filledLine, hasBlock, logOf, morning, notFilledLine, orderLine, partsOf, pressButton, px, rowOf, sentOf,
  uncertainLine, usd, type Ledger, type OrderWire,
} from './e2e-ib-assumed-kit'
import { checkOrders } from './e2e-ib-day-kit'
import { booksOn, linesOn, type IbKit } from './e2e-ib-kit'

const at = (price: string | null): string => px(BigInt(price!)).slice(1)

export async function checkAssumedEnd(k: IbKit, ledger: Ledger): Promise<void> {
  await dashboardWhileAssumed(k, ledger)
  await assumedSellOut(k, ledger)
  await flaggedDay(k)
  await webSellOut(k)
}

// ---- 11. day 8: the dashboard counts what is assumed -----------------------------------------------------------------------------------------------
async function dashboardWhileAssumed(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  await evening(k, A(7))
  const settledByFill = await k.detail()
  c.ok(settledByFill.pendingCount === 0 && !settledByFill.plan.assumedDays.some((d: any) => d.date === A(7)), 'day 7 was settled by the typed sell: none of its orders is assumed')
  await morning(k, A(8))
  const sent8 = await sentOf(k, A(8))
  const [main, average] = sent8 as [OrderWire, OrderWire]
  // Close 42.00: under the main row (about 50.0) and the average row (about 43.77), over the ladder row (33.30); the take-profit (50.35) is far above the high.
  c.ok(main.kind === 'main' && average.kind === 'average' && BigInt(average.price!) >= usd('42.00') && BigInt(sent8.at(-1)!.price!) > usd('42.30'), `day 8 sent: ${sent8.map((o) => `${o.kind} ${o.shares}@${at(o.price)}`).join(', ')}`)
  await evening(k, A(8))
  const bookedShares = booksOf(ledger).shares
  const withDay8 = [...ledger, fill('buy', main.shares, '42.00', A(8)), fill('buy', average.shares, '42.00', A(8))]
  const d = await figures(k, 'with day 8 assumed', withDay8)
  c.ok(filledKinds(d.plan.assumedDays.find((x: any) => x.date === A(8))).join() === 'main,average' && d.pendingCount === 1, 'day 8 assumes the main row and the average row filled')
  // The dashboard reads the same books as the run page: the assumed shares count, at the newest stored close.
  await k.dash('while day 8 is assumed', { shares: d.books.shares, cashCents: d.books.cashCents + d.books.surplusCents, close: usd('42.00'), closeDate: A(8) })
  c.ok(d.books.shares === bookedShares + main.shares + average.shares && d.books.shares !== bookedShares, `the dashboard's ${d.books.shares} shares are the ${bookedShares} booked and the ${d.books.shares - bookedShares} assumed`)
  ledger.push(...withDay8.slice(ledger.length))
}

// ---- 9. an assumed sell-out ---------------------------------------------------------------------------------------------------------------------
async function assumedSellOut(k: IbKit, ledger: Ledger): Promise<void> {
  const { c } = k
  const id = k.state.id
  await morning(k, A(9))
  const sent9 = await sentOf(k, A(9))
  const takeProfit = sent9.find((o) => o.kind === 'take-profit')!
  // Close 49.50 is over the main row (about 48.15): no buy fills, and three shares have no quarter sell. The high 50.00 reaches the take-profit (48.99).
  c.ok(takeProfit.shares === 3 && !sent9.some((o) => o.kind === 'quarter') && BigInt(sent9[0]!.price!) < usd('49.50') && BigInt(takeProfit.price!) <= usd('50.00'),
    `day 9 sent a take-profit of all ${takeProfit.shares} sh at ${at(takeProfit.price)}, and no buy reaches the close`)
  await evening(k, A(9))
  const assumed9 = (await k.detail()).plan.assumedDays.find((x: any) => x.date === A(9))
  c.ok(filledKinds(assumed9).join() === 'take-profit' && rowOf(assumed9, 'take-profit').fillPrice === takeProfit.price, 'day 9 assumes the take-profit filled, at its own price')
  ledger.push(fill('sell', 3, at(takeProfit.price), A(9)))
  const sold = await figures(k, 'with day 9 assumed', ledger)
  c.ok(sold.books.shares === 0 && sold.pendingCount === 2 && sold.plan.blocked === 'unsettled', 'the assumed sell-out leaves no shares: the plan of day 10 is blocked, waiting to be settled (2 days pending)')

  // Day 10: the first pass sends no orders and tells the owner why; the passes after it find that written.
  const first = await morning(k, A(10))
  const sent8 = await sentOf(k, A(8))
  const block = [
    t('ib-assumed-day', 'en', { date: A(8), close: px(usd('42.00')) }), filledLine(sent8[0]!, usd('42.00')), filledLine(sent8[1]!, usd('42.00')), uncertainLine(sent8.at(-1)!),
    notFilledLine(1), t('ib-assumed-day', 'en', { date: A(9), close: px(usd('49.50')) }), filledLine(takeProfit, BigInt(takeProfit.price!)), notFilledLine(sent9.length - 1),
    t('ib-assumed-days-how-waiting', 'en'),
  ]
  const button = k.extras.at(-1)!
  c.ok(first.counts.skipped === 1 && first.counts.sent === 0 && first.counts.failed === 0 && first.msgs.length === 1 && first.msgs[0]!.startsWith(t('ib-skipped-unsettled', 'en', { name: AQ_NAME, ticker: AQ, date: A(10) })) && hasBlock(first.msgs[0]!, block),
    `the 04:30 pass says the cycle looks finished and lists the days it waits on:\n    ${block.join('\n    ')}`)
  const last = await morning(k, A(10), true)
  c.ok(last.counts.sent === 0 && last.counts.skipped === 0 && last.counts.waiting === 1 && last.msgs.length === 0 && (await logOf(k, A(10), 'skipped')).length === 1,
    `the 07:00 pass finds the skipped day written: it counts the run waiting and sends nothing: ${JSON.stringify(last.counts)}`)
  const data = `ib:f:${id}:${A(9)}`
  c.ok(button.text === first.msgs[0] && JSON.stringify((button.extra as any).reply_markup.inline_keyboard) === JSON.stringify([[{ text: t('ib-btn-filled-assumed', 'en'), callback_data: data }]]),
    `the message carries the button (${data})`)
  const skipped = await logOf(k, A(10), 'skipped')
  c.ok(skipped.length === 1 && skipped[0].state.assumedDays.length === 2 && (await k.repos.ibHoldRepo.listForRun(id)).length === 0, 'one skipped row is logged, with the two assumed days, and no hold')

  // The button's press would end cycle 1: it answers the warning with the two days it books and the Confirm / Cancel keyboard, and books nothing.
  k.clock(A(10), '07:05')
  const bot = pressButton(k)
  const fillsAsked = ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length
  const marksAsked = (await k.repos.ibSettledDayRepo.listForRun(id)).length
  await bot.press('chat-1', data)
  const fillWord = (kind: IbOrderKind, side: 'buy' | 'sell', shares: number, price: bigint): string =>
    t('ib-cycle-ends-fill', 'en', { kind: t(`ib-kind-${kind}`, 'en'), side: t(`ib-side-${side}`, 'en'), shares, price: px(price) })
  const warning = [
    t('ib-cycle-ends-head', 'en', { name: AQ_NAME, ticker: AQ, seq: 1, date: A(10) }), t('ib-cycle-ends-books', 'en'),
    t('ib-cycle-ends-day', 'en', { date: A(8), fills: [fillWord('main', 'buy', sent8[0]!.shares, usd('42.00')), fillWord('average', 'buy', sent8[1]!.shares, usd('42.00'))].join(', ') }),
    t('ib-cycle-ends-day', 'en', { date: A(9), fills: fillWord('take-profit', 'sell', 3, BigInt(takeProfit.price!)) }),
    t('ib-cycle-ends-same-day', 'en', { date: A(9), seq: 1 }), t('ib-cycle-ends-ask', 'en'),
  ].join('\n')
  // Confirm carries the token of the warning's end (12 hex): it is read from the sent keyboard.
  const confirmData = ((bot.sends[0]?.extra as any)?.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data ?? '') as string
  c.ok(bot.sends.length === 1 && bot.sends[0]!.chat === 'chat-1' && bot.sends[0]!.text === warning && new RegExp(`^ib:fc:${id}:${A(9)}:[0-9a-f]{12}$`).test(confirmData)
    && JSON.stringify(bot.sends[0]!.extra) === JSON.stringify({ reply_markup: { inline_keyboard: [[{ text: t('ib-cycle-end-confirm', 'en'), callback_data: confirmData }, { text: t('ib-cycle-end-cancel', 'en'), callback_data: `ib:x:${id}` }]] } }),
  `the press answers the warning that it ends cycle 1 and books both days, with Confirm (${confirmData}) and Cancel:\n    ${warning.split('\n').join('\n    ')}`)
  c.ok(((await k.get(`/ib/runs/${id}/fills`)) as any[]).length === fillsAsked && (await k.repos.ibSettledDayRepo.listForRun(id)).length === marksAsked && ((await k.get(`/ib/runs/${id}/cycles`)) as any[]).length === 1
    && (await logOf(k, A(10), 'resend')).length === 0, 'the warning books nothing: no fill, no mark, no cycle 2 and no orders sent')

  // Confirm books both days, which ends cycle 1 on booked fills; cycle 2 opens and its first buy goes out.
  await bot.press('chat-1', confirmData)
  const items = [t('ib-settled-item', 'en', { date: A(8), n: 2 }), t('ib-settled-item-one', 'en', { date: A(9) })].join(', ')
  c.ok(bot.sends[1]?.text === t('ib-settled', 'en', { name: AQ_NAME, ticker: AQ, list: items }), `the reply to Confirm: ${bot.sends[1]?.text}`)
  const sellOut = ((await k.get(`/ib/runs/${id}/fills`)) as any[]).find((f) => f.filledOn === A(9))
  c.ok(sellOut.source === 'assumed' && sellOut.side === 'sell' && sellOut.shares === 3 && sellOut.orderKind === 'take-profit' && String(sellOut.orderPrice) === takeProfit.price
    && String(sellOut.price) === takeProfit.price && sellOut.fee === feeOf(BigInt(takeProfit.price!), 3), 'the sell-out is booked as an assumed take-profit fill: 3 sh at the order\'s price')
  const end = booksOf(ledger)
  const pool2 = Math.min(200_000, end.cashCents)
  const cycles = (await k.get(`/ib/runs/${id}/cycles`)) as any[]
  c.ok(end.shares === 0 && pool2 === 200_000 && cycles.length === 2 && cycles[0].seq === 2 && cycles[0].startDate === A(10) && cycles[0].poolCents === pool2 && cycles[0].surplusCents === end.cashCents - pool2
    && cycles[1].ended === true && cycles[1].endDate === A(9), `cycle 2 opened on ${A(10)}: its pool ${pool2}c and surplus ${end.cashCents - pool2}c equal the ledger's`)
  // The day was skipped, so these are its first orders: fixed in two parts and logged as its morning row.
  const first10 = await logOf(k, A(10), 'morning')
  const fresh = await k.detail()
  const main = first10[0]?.orders[0] as OrderWire
  c.ok(first10.length === 1 && (await logOf(k, A(10), 'resend')).length === 0 && first10[0].state.cycleSeq === 2 && JSON.stringify(first10[0].orders) === JSON.stringify(fresh.plan.orders)
    && JSON.stringify(await sentOf(k, A(10))) === JSON.stringify(fresh.plan.orders) && main.kind === 'main' && main.shares === 2 && main.price === usd('44.00').toString(),
  'the first orders of the day are fixed and logged as its one morning row, for cycle 2: the first buy of 2 sh at 44.00')
  c.ok(bot.sends.length === 3 && bot.sends[2]!.chat === 'chat-1' && bot.sends[2]!.text.includes(t('ib-orders-head', 'en', { name: AQ_NAME, ticker: AQ, date: A(10), cycle: 2 })) && bot.sends[2]!.text.includes(orderLine(main))
    && bot.sends[2]!.extra === undefined, 'and sent to the allowed chat; with nothing to settle in cycle 2 they carry no button')
  c.ok(fresh.cycle.seq === 2 && fresh.plan.kind === 'first-buy' && fresh.pendingCount === 0 && fresh.plan.provisional === false, 'the run page shows cycle 2: first buy, nothing pending')

  const textsBefore = k.texts().length
  const logBefore = (await k.log()).length
  k.clock(A(10), '07:10')
  const again: any = await k.job(A(10), true)
  c.ok(again === 'idle' && k.texts().length === textsBefore && (await k.log()).length === logBefore, 'a later pass of day 10 does not send the run again: the day is served')
}

// ---- 10. cycle 2: a flagged day -----------------------------------------------------------------------------------------------------------------
async function flaggedDay(k: IbKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  await evening(k, A(10))
  // Close 40.00 fills the first buy of two shares; on day 11 only the take-profit of both shares fills (A11 in e2e-ib-assumed-kit.ts).
  const day10 = [fill('buy', 2, '40.00', A(10))]
  await figures(k, 'with day 10 assumed', day10)
  await morning(k, A(11))
  const sent11 = await sentOf(k, A(11))
  const takeProfit = sent11.find((o) => o.kind === 'take-profit')!
  c.ok(takeProfit.shares === 2 && takeProfit.price === usd('46.00').toString() && BigInt(sent11[0]!.price!) < usd('45.80'), `day 11 sent a take-profit of 2 sh at ${at(takeProfit.price)} and a main row under the close`)
  await evening(k, A(11))
  const both = await k.detail()
  c.ok(filledKinds(both.plan.assumedDays.find((x: any) => x.date === A(11))).join() === 'take-profit' && both.pendingCount === 2 && both.books.shares === 0 && both.plan.blocked === 'unsettled',
    'days 10 and 11 assume a buy of 2 sh and a sell of 2 sh: pending, and the plan of day 12 waits to be settled')

  // A buy of one share typed for day 10 replaces day 10's two: day 11's sell has nothing to sell.
  const typed = await k.send('POST', `/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '40.00', filledOn: A(10) })
  const flagged = await k.detail()
  const day11 = flagged.plan.assumedDays.find((x: any) => x.date === A(11))
  c.ok(typed.status === 201 && flagged.books.shares === 1 && day11.flag === 'misfit' && day11.open === true && rowOf(day11, 'take-profit').outcome === 'filled',
    'POST /fills dated day 10 -> 201: day 11 is flagged misfit (its sell of 2 sh does not fit 1 sh), counted as nothing filled')
  c.ok(flagged.pendingCount === 1 && flagged.plan.shares === 1 && flagged.plan.date === A(12) && flagged.plan.blocked === 'no-price' && flagged.plan.orders.length === 0 && (await partsOf(k, A(12))).length === 0,
    'the flagged day counts in pendingCount, and the plan of day 12 is on the one booked share: blocked no-price until its morning has a price, with no part fixed')

  const extrasBefore = k.extras.length
  const day12 = await morning(k, A(12))
  c.ok(day12.msgs.length === 1 && hasBlock(day12.msgs[0]!, [t('ib-assumed-flag-misfit', 'en', { date: A(11) }), t('ib-assumed-days-how-nobutton', 'en')]) && k.extras.length === extrasBefore,
    'day 12 message: the misfit line for day 11, and no button, since there is nothing the button could settle')
  const cycle2 = (await k.get(`/ib/runs/${id}/cycles`) as any[])[0]
  const params2: IbCycleParams = { ...cycleA, startDate: A(10), poolCents: cycle2.poolCents, surplusCents: cycle2.surplusCents }
  await checkOrders(k, A(12), day12.msgs[0]!, linesOn(booksOn(params2, [fill('buy', 1, '40.00', A(10))], []), true))

  const fills = ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length
  const marks = (await k.repos.ibSettledDayRepo.listForRun(id)).length
  const pressed = await k.send('POST', `/ib/runs/${id}/assumed`, { through: A(11) })
  const body = await jsonOf(pressed)
  c.ok(pressed.status === 200 && body.days.length === 0 && JSON.stringify(body.left) === JSON.stringify([{ date: A(11), flag: 'misfit' }]) && body.fillIds.length === 0
    && ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length === fills && (await k.repos.ibSettledDayRepo.listForRun(id)).length === marks && (await k.detail()).pendingCount === 1,
  `POST /assumed { through: ${A(11)} } leaves the flagged day and names it in left; nothing is stored`)
  const booked = await k.send('PUT', `/ib/runs/${id}/assumed/${A(11)}`, { fills: [] })
  const after = await k.detail()
  c.ok(booked.status === 201 && (await jsonOf(booked)).ids.length === 0 && (await k.repos.ibSettledDayRepo.listForRun(id)).some((m) => m.tradeDate === A(11) && m.how === 'manual')
    && after.pendingCount === 0 && !after.plan.assumedDays.some((x: any) => x.date === A(11)), `PUT /assumed/${A(11)} with no fills -> 201: the day is settled as manual, nothing is pending`)
  const again = await k.send('PUT', `/ib/runs/${id}/assumed/${A(11)}`, { fills: [] })
  c.ok(again.status === 422 && (await jsonOf(again)).error === 'ib-day-not-assumed', 'a settled day is not an assumed day any more: 422 ib-day-not-assumed')
}

// ---- 12. a second assumed sell-out, settled through the web route -----------------------------------------------------------------------------------
async function webSellOut(k: IbKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  await evening(k, A(12))
  const sent12 = await sentOf(k, A(12))
  const takeProfit = sent12.find((o) => o.kind === 'take-profit')!
  const sold = await k.detail()
  const day12 = sold.plan.assumedDays.find((x: any) => x.date === A(12))
  c.ok(takeProfit.shares === 1 && takeProfit.price === usd('46.00').toString() && filledKinds(day12).join() === 'take-profit' && sold.books.shares === 0 && sold.plan.blocked === 'unsettled',
    `day 12 sent a take-profit of 1 sh at 46.00; the high 49.00 fills it, so the assumed sell-out leaves the plan of day 13 waiting to be settled`)
  const first = await morning(k, A(13))
  c.ok(first.counts.skipped === 1 && first.msgs.length === 1 && first.msgs[0]!.startsWith(t('ib-skipped-unsettled', 'en', { name: AQ_NAME, ticker: AQ, date: A(13) })), 'the 04:30 pass of day 13 says the cycle looks finished')
  const last = await morning(k, A(13), true)
  c.ok(last.counts.skipped === 0 && last.counts.waiting === 1 && last.msgs.length === 0, 'the 07:00 pass of day 13 counts the run waiting and says nothing more')
  c.ok((await logOf(k, A(13), 'skipped')).length === 1 && (await k.repos.ibHoldRepo.listForRun(id)).length === 0, 'day 13 has one skipped row and no hold: a run waiting to be settled is not held')

  // The web route settles it and sends the new cycle's orders, as the button does.
  k.clock(A(13), '07:05')
  const httpBefore = k.httpSent.length
  const fillsAsked = ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length
  const asked = await k.send('POST', `/ib/runs/${id}/assumed`, { through: A(12) })
  const askedBody = await jsonOf(asked)
  c.ok(asked.status === 409 && /^[0-9a-f]{12}$/.test(askedBody.token) && JSON.stringify(askedBody) === JSON.stringify({
    error: 'ib-cycle-ends', endsOn: A(13), seq: 2, book: [{ date: A(12), fills: [{ side: 'sell', kind: 'take-profit', shares: 1, price: takeProfit.price }] }],
    token: askedBody.token, leaves: [],
  }) && ((await k.get(`/ib/runs/${id}/fills`)) as any[]).length === fillsAsked && k.httpSent.length === httpBefore,
  `POST /assumed { through: ${A(12)} } -> 409 ib-cycle-ends: it ends cycle 2 on ${A(13)} and books day 12 (a sell of 1 sh at 46.00); nothing written, nothing sent`)
  const pressed = await k.send('POST', `/ib/runs/${id}/assumed`, { through: A(12), acceptCycleEnd: askedBody.token })
  const body = await jsonOf(pressed)
  const first13 = await logOf(k, A(13), 'morning')
  const fresh = await k.detail()
  c.ok(pressed.status === 200 && body.days.length === 1 && body.days[0].date === A(12) && body.left.length === 0 && body.orders === 'sent' && fresh.cycle.seq === 3,
    `POST /assumed { through: ${A(12)} } -> 200, orders sent: cycle 3 is open`)
  c.ok(first13.length === 1 && (await logOf(k, A(13), 'resend')).length === 0 && first13[0].state.cycleSeq === 3 && JSON.stringify(first13[0].orders) === JSON.stringify(fresh.plan.orders) && fresh.plan.orders.length > 0
    && k.httpSent.length === httpBefore + 1 && k.httpSent.at(-1)!.includes(t('ib-orders-head', 'en', { name: AQ_NAME, ticker: AQ, date: A(13), cycle: 3 })) && fresh.sent === 'same',
  'the orders of cycle 3 are logged as one morning row, sent as one message, and are the ones the run page shows')

  // The next morning day 13 is an assumed day: its first buy filled at the close.
  await evening(k, A(13))
  await morning(k, A(14))
  const next = await k.detail()
  const day13 = next.plan.assumedDays.find((x: any) => x.date === A(13))
  c.ok(day13 !== undefined && day13.flag === null && day13.open === true && filledKinds(day13)[0] === 'main' && next.pendingCount === 1 && next.books.shares > 0,
    `day 13 is assumed: the first buy of cycle 3 and the ladder rows above the close 47.00 filled (${day13 ? filledKinds(day13).join() : 'no such day'})`)
}
