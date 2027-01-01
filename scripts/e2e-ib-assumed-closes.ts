/**
 * The assumed-fills e2e, day 14 (see e2e-ib-assumed.ts): a corrected close of yesterday. After the 04:30 job assumed day 13's first buy filled,
 * the provider answers a higher close for day 13 (above the first buy's price, so that it no longer fills): the 05:00 pass's split step stores
 * it and the late-bound daily hook (e2e-ctx.ts, `e2eDaily`) sends one plain notice, no orders: those fixed at 04:30 stay. The 06:00 pass's same
 * figures send nothing. Then "Edit and book" settles day 13 as the owner's broker shows it, a second correction of the close sends nothing (a day
 * the owner booked never moves), and day 15's morning sends orders on the books. Day 15 is then paused after those orders and resumed: its close
 * and high would have filled both stored parts, and neither reaches the books.
 */
import { t } from '../packages/telegram/src/i18n'
import { makeDailyChangedHook } from '../apps/server/src/wire/ib-after-closes'
import type { IbCycleParams } from '../packages/strategies/src/infinite-buying'
import { e2eDaily, jsonOf, spiedHook } from './e2e-ctx'
import { A, AQ, CLOSES, HIGHS, cycleA, evening, fill, filledKinds, logOf, morning, orderLine, px, rowOf, sentOf, usd, type Ledger } from './e2e-ib-assumed-kit'
import { booksChanged, cancelText, checkOrders, checkVoidDay, markOf, partsText } from './e2e-ib-day-kit'
import { booksOn, type IbKit } from './e2e-ib-kit'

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
    const sent13 = await sentOf(k, prior)
    const main13 = sent13[0]!
    const d0 = await k.detail()
    const a0 = d0.plan.assumedDays.find((x: any) => x.date === prior)
    c.ok(main13.kind === 'main' && BigInt(main13.price!) < usd('53.00') && BigInt(main13.price!) >= usd('47.00') && filledKinds(a0)[0] === 'main' && rowOf(a0, 'main').fillPrice === usd('47.00').toString()
      && d0.sent === 'same' && (await logOf(k, day, 'resend')).length === 0 && (await logOf(k, day, 'morning')).length === 1,
    `before the correction: day 13's first buy (${main13.shares} sh at ${px(BigInt(main13.price!))}) is assumed filled at the close ${px(usd('47.00'))}; day 14's orders were sent once at 04:30 and stand`)

    // ---- 05:00: the pass's split step stores the corrected close; the owner is told once that the orders no longer match ---------------------
    CLOSES[prior] = '53.00'
    HIGHS[prior] = '53.40'
    k.clock(day, '05:00')
    const parts14 = await partsText(k, day)
    const textsBefore = k.texts().length
    const pass1: any = await k.job(day)
    await hook.idle()
    const msgs1 = k.texts().slice(textsBefore)
    const stored = (await k.repos.priceHistoryRepo.listForTicker(AQ)).find((r) => r.tradeDate === prior)
    c.ok(stored?.close === usd('53.00') && stored.high === usd('53.40') && pass1.sent === 0 && pass1.failed === 0 && calls.join() === `${AQ} ${prior}`,
      `the 05:00 pass stored the corrected close ${px(usd('53.00'))} and high of day 13, reported the date to the hook and sent nothing itself: ${JSON.stringify(pass1)}`)
    const d1 = await k.detail()
    const a1 = d1.plan.assumedDays.find((x: any) => x.date === prior)
    c.ok(msgs1.length === 1 && msgs1[0] === booksChanged(k, day), `exactly one new message, the plain notice for ${day}, and no orders: ${msgs1.join(' | ')}`)
    c.ok((await logOf(k, day, 'resend')).length === 0 && (await logOf(k, day, 'changed')).length === 1 && (await partsText(k, day)) === parts14 && d1.sent === 'differs',
      'no resend row; the notice has its changed row, the parts of day 14 are as sent at 04:30, and the run page says they differ')
    c.ok(a1.close === usd('53.00').toString() && a1.flag === null && a1.open === false && filledKinds(a1).length === 0 && rowOf(a1, 'main').outcome === 'not-filled' && d1.pendingCount === 0 && d1.books.shares === 0
      && d0.books.shares > 0 && JSON.stringify(d1.plan.orders) !== JSON.stringify(d0.plan.orders),
    `day 13's main row reads not-filled at the new close, nothing is assumed filled, and the books' plan changed: the position went from ${d0.books.shares} sh to ${d1.books.shares}`)
    c.ok(d1.plan.orders[0].kind === 'main' && d1.plan.orders[0].price === usd('51.70').toString() && d1.plan.orders[0].shares === 1 && d1.plan.t === '0.000' && d1.plan.lastClose === usd('53.00').toString(),
      `the run page plans the flat position: T ${d1.plan.t}, last close ${px(usd('53.00'))}, first buy 1 sh at ${px(usd('51.70'))}`)

    // ---- 06:00: the same figures again: nothing is reported, nothing is sent -----------------------------------------------------------------
    k.clock(day, '06:00')
    const rowsBefore = (await k.log()).length
    const textsBefore2 = k.texts().length
    const pass2: any = await k.job(day)
    await hook.idle()
    c.ok(pass2.sent === 0 && k.texts().length === textsBefore2 && (await k.log()).length === rowsBefore && (await k.detail()).sent === 'differs' && (await partsText(k, day)) === parts14 && calls.length === 1,
      'the 06:00 pass stores the same figures: nothing is reported to the hook, no message and no new log row')

    // ---- "Edit and book" for day 13: the owner's broker shows the first buy filled -------------------------------------------------------------
    k.clock(day, '06:10')
    const fills = [{ side: 'buy', shares: main13.shares, price: '47.20', orderKind: 'main' }]
    const [textsEdit, webEdit] = [k.texts().length, k.httpSent.length]
    const edited = await k.send('PUT', `/ib/runs/${id}/assumed/${prior}`, { fills })
    const body = await jsonOf(edited)
    const marks = await k.repos.ibSettledDayRepo.listForRun(id)
    c.ok(edited.status === 201 && body.ids.length === 1 && marks.some((m) => m.tradeDate === prior && m.how === 'manual') && !(await k.detail()).plan.assumedDays.some((x: any) => x.date === prior),
      `PUT /assumed/${prior} with the first buy typed -> 201: day 13 is settled as manual and no longer assumed`)
    c.ok(body.orders === 'differ' && k.texts().length === textsEdit && k.httpSent.length === webEdit && (await partsText(k, day)) === parts14,
      'its answer says the orders differ; the owner was told once today, so nothing more is sent')

    // ---- 06:30: the close of day 13 is corrected again: a booked day moves nothing and sends nothing -------------------------------------------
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
      && held(d3.books) === held(booksAfter) && d3.books.evalCents === 5400 && d3.sent === 'differs' && (await partsText(k, day)) === parts14 && !d3.plan.assumedDays.some((x: any) => x.date === prior),
    'the close stored again at 54.00 for the day the owner booked is reported to the hook, which sends no message, no new log row, the shares, cash and orders unchanged (only the valuation follows the close)')

    // ---- day 15: the next morning's orders are on the books -------------------------------------------------------------------------------------
    CLOSES[day] = '52.00'
    HIGHS[day] = '52.40'
    await evening(k, day)
    await hook.idle()
    await k.settle(day)
    k.PRE[A(15)] = '52.00'
    const next = await morning(k, A(15))
    await hook.idle()
    const cycle3 = ((await k.get(`/ib/runs/${id}/cycles`)) as any[])[0]
    const params3: IbCycleParams = { ...cycleA, startDate: prior, poolCents: cycle3.poolCents, surplusCents: cycle3.surplusCents }
    c.ok(next.counts.sent === 1 && next.counts.failed === 0 && next.msgs.length === 1 && cycle3.seq === 3, `the 04:30 pass of day 15 sends one orders message: ${JSON.stringify(next.counts)}`)
    // The main row's half of the day's budget buys no whole share, so the engine forces one.
    const books15 = booksOn(params3, [fill('buy', main13.shares, '47.20', prior)], [])
    c.ok(books15.b.shares === 1 && books15.b.avg === usd('47.20') && books15.star === usd('53.95'), `day 15 is planned on ${books15.b.shares} sh at ${px(books15.b.avg)}, star price ${px(books15.star)}`)
    const lines = [
      orderLine({ side: 'buy', type: 'loc', kind: 'main', price: (books15.star - 100n).toString(), shares: 1, remarks: ['forced-minimum'] }),
      orderLine({ side: 'buy', type: 'loc', kind: 'average', price: usd('47.20').toString(), shares: 1, remarks: [] }),
      orderLine({ side: 'sell', type: 'limit', kind: 'take-profit', price: usd('54.28').toString(), shares: 1, remarks: [] }),
    ]
    await checkOrders(k, A(15), next.msgs[0]!, lines)

    // ---- day 15: paused after its orders went out, resumed; the void orders of both parts never reach the books --------------------------------
    k.clock(A(15), '10:00')
    const [parts15, sent15] = [await partsText(k, A(15)), await sentOf(k, A(15))]
    const [textsPause, webPause] = [k.texts().length, k.httpSent.length]
    const pause = await k.send('PATCH', `/ib/runs/${id}`, { status: 'paused' })
    c.ok(pause.status === 200 && JSON.stringify(k.httpSent.slice(webPause)) === JSON.stringify([cancelText(k, A(15), sent15, { cause: 'pause' })]) && k.texts().length === textsPause
      && JSON.stringify(await markOf(k, A(15))) === JSON.stringify({ tradeDate: A(15), by: { cause: 'pause' } }) && (await partsText(k, A(15))) === parts15,
    'paused after the orders went out: one cancel message, the mark, the parts as sent')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })).status === 200, 'and resumed -> 200')
    // The close is under both buy rows and the high over the take-profit: had the day not been cancelled, both parts would fill.
    CLOSES[A(15)] = '46.00'
    HIGHS[A(15)] = '55.00'
    k.PRE[A(16)] = '52.00'
    const after = await morning(k, A(16))
    await hook.idle()
    c.ok(after.counts.sent === 1 && after.counts.failed === 0 && after.msgs.length === 1, `the 04:30 pass of day 16 sends one orders message: ${JSON.stringify(after.counts)}`)
    await checkOrders(k, A(16), after.msgs[0]!, lines)
    await checkVoidDay(k, A(15), books15.b, 'reached')
    CLOSES[A(16)] = '52.00'
    HIGHS[A(16)] = '52.40'
    await evening(k, A(16))
    await hook.idle()
    await k.settle(A(16))
    k.clock(A(16), '17:10')
    await checkVoidDay(k, A(15), books15.b, 'reached')
  } finally {
    e2eDaily.hook = null
  }
}
