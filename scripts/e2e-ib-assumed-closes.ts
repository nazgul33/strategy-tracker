/**
 * The assumed-fills e2e, day 14 (see e2e-ib-assumed.ts): a corrected close of yesterday. After the 04:30 job assumed day 13's first buy filled,
 * the provider answers a higher close for day 13 (above the first buy's price, so that it no longer fills): the 05:00 pass's split step stores
 * it, the late-bound daily hook (e2e-ctx.ts, `e2eDaily`) sends the changed orders once with the replace line, and the 06:00 pass's same figures
 * send nothing. Then "Edit and book" settles day 13 as the owner's broker shows it, and a second correction of the close sends nothing: a day the
 * owner booked never moves or resends.
 */
import { t } from '../packages/telegram/src/i18n'
import { makeDailyChangedHook } from '../apps/server/src/wire/ib-after-closes'
import { e2eDaily, jsonOf, spiedHook } from './e2e-ctx'
import { A, AQ, AQ_NAME, AQ_SPLITS, CLOSES, HIGHS, filledKinds, logOf, orderLine, orderLinesIn, px, rowOf, usd, type Ledger, type OrderWire } from './e2e-ib-assumed-kit'
import type { IbKit } from './e2e-ib-kit'

export async function checkCorrectedClose(k: IbKit, _ledger: Ledger): Promise<void> {
  const { c } = k
  const id = k.state.id
  const day = A(14)
  const prior = A(13)
  const { hook, calls } = spiedHook(makeDailyChangedHook({ ...k.deps(day), now: k.now }))
  e2eDaily.hook = hook
  try {
    // ---- day 14, 04:30 job done: day 13's first buy is assumed filled at the close 47.00 ---------------------------------------------------
    k.clock(day, '04:45')
    const sent13 = (await logOf(k, prior, 'resend'))[0].orders as OrderWire[]
    const main13 = sent13[0]!
    const d0 = await k.detail()
    const a0 = d0.plan.assumedDays.find((x: any) => x.date === prior)
    c.ok(main13.kind === 'main' && BigInt(main13.price!) < usd('53.00') && BigInt(main13.price!) >= usd('47.00') && filledKinds(a0)[0] === 'main' && rowOf(a0, 'main').fillPrice === usd('47.00').toString()
      && d0.sent === 'same' && (await logOf(k, day, 'resend')).length === 0 && (await logOf(k, day, 'morning')).length === 1,
    `before the correction: day 13's first buy (${main13.shares} sh at ${px(BigInt(main13.price!))}) is assumed filled at the close ${px(usd('47.00'))}; day 14's orders were sent once at 04:30 and stand`)

    // ---- 05:00: the pass's split step stores the corrected close, and the changed orders go out once -----------------------------------------
    CLOSES[prior] = '53.00'
    HIGHS[prior] = '53.40'
    k.clock(day, '05:00')
    const textsBefore = k.texts().length
    const pass1: any = await k.job(day)
    await hook.idle()
    const msgs1 = k.texts().slice(textsBefore)
    const stored = (await k.repos.priceHistoryRepo.listForTicker(AQ)).find((r) => r.tradeDate === prior)
    c.ok(stored?.close === usd('53.00') && stored.high === usd('53.40') && pass1.sent === 0 && pass1.failed === 0 && calls.join() === `${AQ} ${prior}`,
      `the 05:00 pass stored the corrected close ${px(usd('53.00'))} and high of day 13, reported the date to the hook and sent nothing itself: ${JSON.stringify(pass1)}`)
    const d1 = await k.detail()
    const a1 = d1.plan.assumedDays.find((x: any) => x.date === prior)
    c.ok(msgs1.length === 1 && msgs1[0]!.split('\n')[0] === t('ib-orders-head', 'en', { name: AQ_NAME, ticker: AQ, date: day, cycle: 3 }) && msgs1[0]!.split('\n')[1] === 'These replace the orders sent earlier today.',
      `exactly one new message, the orders of ${day} with the replace line right after the head: ${msgs1[0]?.split('\n').slice(0, 2).join(' | ')}`)
    const resent = await logOf(k, day, 'resend')
    c.ok(resent.length === 1 && JSON.stringify(resent[0].orders) === JSON.stringify(d1.plan.orders) && d1.sent === 'same'
      && orderLinesIn(msgs1[0]!).length === d1.plan.orders.length && d1.plan.orders.every((o: OrderWire) => msgs1[0]!.includes(orderLine(o))),
    "one new resend row of day 14, with the plan's orders; they no longer differ from the plan, and the message has no other order line")
    c.ok(a1.close === usd('53.00').toString() && a1.flag === null && a1.open === false && filledKinds(a1).length === 0 && rowOf(a1, 'main').outcome === 'not-filled' && d1.pendingCount === 0 && d1.books.shares === 0
      && d0.books.shares > 0 && JSON.stringify(d1.plan.orders) !== JSON.stringify(d0.plan.orders),
    `day 13's main row reads not-filled at the new close, nothing is assumed filled, and today's orders changed: the position went from ${d0.books.shares} sh to ${d1.books.shares}`)
    const message = [
      t('ib-orders-head', 'en', { name: AQ_NAME, ticker: AQ, date: day, cycle: 3 }), 'These replace the orders sent earlier today.',
      t('ib-assumed-day-none', 'en', { date: prior, close: px(usd('53.00')) }), t('ib-assumed-days-how', 'en'),
      t('ib-mode', 'en', { mode: t('ib-day-first-buy', 'en') }), t('ib-t-line', 'en', { t: d1.plan.t, splits: AQ_SPLITS }), t('ib-last-close', 'en', { price: px(usd('53.00')) }),
      t('ib-ref-premarket', 'en', { price: px(usd('47.00')) }), t('ib-books-flat', 'en', { cash: px(BigInt(d1.books.cashCents) * 100n) }), ...d1.plan.orders.map(orderLine),
    ].join('\n')
    c.ok(msgs1[0] === message && d1.plan.orders[0].kind === 'main' && d1.plan.orders[0].price === usd('51.70').toString() && d1.plan.orders[0].shares === 1,
      `the whole message is the replacement for the flat position: day 13 explained as "no order assumed filled" at ${px(usd('53.00'))}, first buy 1 sh at ${px(usd('51.70'))}`)

    // ---- 06:00: the same figures again: nothing is reported, nothing is sent -----------------------------------------------------------------
    k.clock(day, '06:00')
    const rowsBefore = (await k.log()).length
    const textsBefore2 = k.texts().length
    const pass2: any = await k.job(day)
    await hook.idle()
    c.ok(pass2.sent === 0 && k.texts().length === textsBefore2 && (await k.log()).length === rowsBefore && (await k.detail()).sent === 'same' && calls.length === 1,
      'the 06:00 pass stores the same figures: nothing is reported to the hook, no message and no new log row')

    // ---- "Edit and book" for day 13: the owner's broker shows the first buy filled -------------------------------------------------------------
    k.clock(day, '06:10')
    const fills = [{ side: 'buy', shares: main13.shares, price: '47.20', orderKind: 'main' }]
    const edited = await k.send('PUT', `/ib/runs/${id}/assumed/${prior}`, { fills })
    const body = await jsonOf(edited)
    const marks = await k.repos.ibSettledDayRepo.listForRun(id)
    c.ok(edited.status === 201 && body.ids.length === 1 && marks.some((m) => m.tradeDate === prior && m.how === 'manual') && !(await k.detail()).plan.assumedDays.some((x: any) => x.date === prior),
      `PUT /assumed/${prior} with the first buy typed -> 201: day 13 is settled as manual and no longer assumed`)

    // ---- 06:30: the close of day 13 is corrected again: a booked day moves nothing and sends nothing -------------------------------------------
    // The messages are counted from after the settle's own answer (it may send changed orders itself).
    const textsAfter = k.texts().length
    const webAfter = k.httpSent.length
    const rowsAfter = (await k.log()).length
    const booksAfter = (await k.detail()).books
    CLOSES[prior] = '54.00'
    HIGHS[prior] = '54.40'
    k.clock(day, '06:30')
    const pass3: any = await k.job(day)
    await hook.idle()
    const stored3 = (await k.repos.priceHistoryRepo.listForTicker(AQ)).find((r) => r.tradeDate === prior)
    const d3 = await k.detail()
    // The figures the books hold; `evalCents` and `valueCents` value the shares at the newest stored close, which is what moved.
    const held = (b: any) => JSON.stringify([b.shares, b.avg, b.cashCents, b.surplusCents, b.runFeesCents])
    c.ok(stored3?.close === usd('54.00') && pass3.sent === 0 && calls.join() === `${AQ} ${prior},${AQ} ${prior}` && k.texts().length === textsAfter && k.httpSent.length === webAfter && (await k.log()).length === rowsAfter
      && held(d3.books) === held(booksAfter) && d3.books.evalCents === 5400 && d3.sent === 'same' && !d3.plan.assumedDays.some((x: any) => x.date === prior),
    'the close stored again at 54.00 for the day the owner booked is reported to the hook, which sends no message, no new log row, the shares, cash and orders unchanged (only the valuation follows the close)')
  } finally {
    e2eDaily.hook = null
  }
}
