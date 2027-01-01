/**
 * The Infinite Buying candles step, days 9 to 13 (e2e-ib-candles.ts and e2e-ib-candles-more.ts have the earlier days):
 *   day 9, 10  a past day that gains candles: day 9's collector runs stop at 10:33, so its afternoon (a 14:00 candle that reaches the take-profit) is a hole
 *              the next morning's 04:33 run fills in; the orders of day 10, sent at 04:30 on the old judgement, stay as sent with one plain notice,
 *              and day 11's orders are on the new books
 *   day 11     there is no price of today at 04:30: the pass tells so and holds the day; the 04:00 candle the 04:33 run stores (below the
 *              take-profit's acceptance line, so that it carries the remark) has ended, so the 05:00 pass stores it as the reference and sends the
 *              orders; the 06:00 pass sends nothing and the log check of both rows is same
 *   day 12     the run is paused through the morning: the 04:30 pass sends only the paused line (2 days to settle); the 04:33 run stores candles
 *              and no reference; resumed at 07:15 the plan is blocked `no-price`, the 07:30 pass sends the orders on the newest ended candle
 *              (05:00 New York: the kit's clock is UTC-5 and the days from 2027-03-14 are UTC-4), and "Resend" repeats them
 *   day 13     the run is paused through the morning (the 04:30 pass sends only the paused line, 3 days to settle) and resumed at 06:00 (the plan
 *              blocked `no-price`, no candle stored): the 07:00 pass stores the provider's pre-market price and sends the orders, the 07:30 pass
 *              does nothing, and "Resend" repeats them
 */
import { renderIbPausedDay } from '../packages/telegram/src/ib'
import { t } from '../packages/telegram/src/i18n'
import { jsonOf } from './e2e-ctx'
import { partsOf, sentOf } from './e2e-ib-assumed-kit'
import { CN, CN_NAME, S, afterBuys, checkOnBooks, dayOf, morningOf, nothing, px, same, startOf, takeProfitOn, tpOf, tpRow, usd, type Books, type CandlesKit } from './e2e-ib-candles-kit'
import { checkClosePendingBook } from './e2e-ib-candles-pending'
import { booksChanged, partsText } from './e2e-ib-day-kit'

export async function checkCandlesEnd(k: CandlesKit): Promise<void> {
  await noPriceMorning(k, await pastDayGains(k))
  await pausedWithCandles(k)
  await pausedWithProviderPrice(k)
  await checkClosePendingBook(k)
  const { c, provider } = k
  c.ok(provider.violations.length === 0 && provider.requests.some((r) => r.interval === '30m'), `every request of the story asked for events=splits, and every candles request for includePrePost=true (${provider.requests.length} requests)`)
  c.ok((await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })).status === 200, `the run of ${CN} is closed`)
}

const pausedLine = (days: number): string => renderIbPausedDay({ name: CN_NAME, ticker: CN, days }, 'en')
const uncertainLine = (o: { shares: number; price: bigint }): string =>
  t('ib-assumed-uncertain', 'en', { side: t('ib-side-sell', 'en'), type: t('ib-type-limit', 'en'), shares: o.shares, price: px(o.price), kind: t('ib-kind-take-profit', 'en') })

// ---- days 9 and 10: a past day gains candles ----------------------------------------------------------------------------------------------------
async function pastDayGains(k: CandlesKit): Promise<Books> {
  const { c } = k
  const id = k.state.id
  const hole = S(9)
  const day = S(10)

  // day 9: the collector runs in the morning only; the price is reached at 14:00, which the provider has and the app has not stored
  const { tp } = await morningOf(k, hole, 'day 9')
  const first = await k.collect(hole, '04:33')
  c.ok(same(first.counts.gained, { [CN]: [S(8)] }) && first.msgs.length === 0, 'the 04:33 run fills in the afternoon of day 8 and sends nothing: the orders are the same')
  c.ok((await k.collect(hole, '10:33')).msgs.length === 0, 'the 10:33 run: nothing reached, nothing said')
  k.candle(hole, '14:00', tp.price)
  await k.closeDay(hole)
  const d1 = await k.detail()
  c.ok(tpRow(dayOf(d1, hole)).outcome === 'uncertain' && d1.pendingCount === 1 && !(await k.repos.priceBarRepo.barsOn(CN, [hole])).some((b) => b.startAt === slot(hole, '14:00')),
    'at the close of day 9 the 14:00 candle is not stored and no stored price reached the take-profit: uncertain, counted as not filled')

  // day 10: the morning's orders are made on that judgement; the 04:33 run fills the hole in, the sale is assumed, the books change
  const morning = await k.pass(day, '04:30')
  const dBefore = await k.detail()
  const before = tpOf(dBefore)
  c.ok(morning.counts.sent === 1 && morning.msgs[0]!.includes(uncertainLine(tp)), `the 04:30 orders of day 10 explain day 9: ${uncertainLine(tp)}`)
  const parts = await partsText(k, day)
  const since = await k.mark()
  const run = await k.collect(day, '04:33')
  const d2 = await k.detail()
  const after = tpOf(d2)
  c.ok(same(run.counts.gained, { [CN]: [hole] }) && same(run.msgs, [booksChanged(k, day)]) && (await since()).web.length === 0,
    `the 04:33 run fills in day 9's afternoon and sends one message, the plain notice: ${JSON.stringify(run.msgs)}`)
  c.ok((await partsText(k, day)) === parts && same((await sentOf(k, day)).find((o) => o.kind === 'take-profit'), before.order) && d2.sent === 'differs',
    `the stored parts are unchanged, the take-profit sent stays ${before.shares} sh, and the run page says the orders differ`)
  const seen = { by: 'candle', at: startOf(hole, '14:00'), session: 'regular' }
  c.ok(dayOf(d2, hole).close === usd('9.00').toString() && tpRow(dayOf(d2, hole)).outcome === 'filled' && same(tpRow(dayOf(d2, hole)).seen, seen),
    'day 9 is explained on the run page, with its close and the half hour the take-profit was reached in: filled, seen in the 14:00 candle')
  // the sale counts once: the plan holds exactly what the first plan held less the shares of day 9's take-profit, and the new take-profit is what is left after the quarter
  const left = dBefore.plan.shares - tp.shares
  c.ok(d2.plan.shares === left && after.shares === left - Math.floor(left / 4) && d2.books.shares === dBefore.books.shares - tp.shares,
    `the sale is counted once: ${dBefore.plan.shares} sh - ${tp.shares} sold = ${left} sh, so the plan's take-profit is ${after.shares} sh (the one sent was ${before.shares})`)
  const changed = async () => (await k.log()).filter((e) => e.tradeDate === day && e.kind === 'changed').length
  c.ok(same(await k.sentRows(day), [{ kind: 'morning', tp: before.price }]) && (await changed()) === 1 && !(await k.notified(day, 'settle-waiting')),
    "the day's log has the morning row and one changed row, no resend row; the waiting message was not needed")
  const second = await k.collect(day, '05:03')
  c.ok(second.msgs.length === 0 && second.counts.gained === undefined && (await k.sentRows(day)).length === 1 && (await changed()) === 1, 'a second run gains nothing and sends nothing')

  await k.collect(day, '10:33')
  k.clock(day, '10:40')
  const pressSince = await k.mark()
  const press = await jsonOf(await k.send('POST', `/ib/runs/${id}/assumed`, { through: hole }))
  const fills = (await k.fills()).filter((f) => f.filledOn === hole)
  const d3 = await k.detail()
  c.ok(press.days[0].date === hole && press.orders === 'differ' && nothing(await pressSince()) && fills[0].orderKind === 'take-profit' && fills[0].dayPart === 'before-close' && fills[0].source === 'assumed' && d3.pendingCount === d2.pendingCount - 1,
    '"Filled as assumed" for day 9 stores the sale before the close, answers that the orders differ and sends nothing: the day was told')
  await k.closeDay(day)
  // The books day 11 is planned on: those of 10:40 and the buys of day 10, assumed on the orders as they were sent.
  const d4 = await k.detail()
  const books = afterBuys(d3.books, dayOf(d4, day).rows)
  c.ok(d4.books.shares === books.shares && d4.books.avg === books.avg && books.shares > d3.books.shares, `day 10 is assumed on its sent orders: ${books.shares} sh at ${px(BigInt(books.avg))}`)
  return books
}

const slot = (date: string, hhmm: string): number => Date.parse(startOf(date, hhmm)) / 1000

// ---- day 11: no price of today, then a stored candle -------------------------------------------------------------------------------------------
async function noPriceMorning(k: CandlesKit, books: Books): Promise<void> {
  const { c, repos } = k
  const id = k.state.id

  // day 11: the 04:30 pass has no price of today (none from the provider, no candle of the day yet): no orders, told, the day held
  const day = S(11)
  const noPrice = `${t('ib-skipped-no-price', 'en', { name: CN_NAME, ticker: CN, date: day })} ${t('ib-skipped-retry', 'en', { until: '15:00' })} ${t('ib-skipped-held', 'en')}`
  const job = await k.pass(day, '04:30')
  const d0 = await k.detail()
  c.ok(same(job.counts, { sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 }) && same(job.msgs, [noPrice]), `the 04:30 pass has no price of today: one message, with the retry and held lines: ${JSON.stringify(job.msgs)}`)
  c.ok(d0.plan.blocked === 'no-price' && d0.plan.orders.length === 0 && d0.plan.ref === null && d0.plan.provisional === false && d0.sent === 'none' && d0.plan.shares === books.shares && d0.plan.avg === books.avg
    && (await partsOf(k, day)).length === 0 && (await repos.ibRefPriceRepo.get(CN, day)) === null && (await repos.ibHoldRepo.listForRun(id)).length === 1,
  `the plan is blocked no-price on the new books (${books.shares} sh), with no orders and no reference; no part is fixed, no price is stored, the day is held`)
  const cents = Number(takeProfitOn(books).price * 10n / 13n / 100n) - 5
  const price = BigInt(cents) * 100n
  k.candle(day, '04:00', price, cents)
  const run = await k.collect(day, '04:33')
  const bars = await repos.priceBarRepo.barsOn(CN, [day])
  c.ok(same(run.counts.gained, { [CN]: [S(10)] }) && run.msgs.length === 0 && bars.some((b) => b.startAt === slot(day, '04:00') && b.close === price) && (await repos.ibRefPriceRepo.get(CN, day)) === null,
    `the 04:33 run stores the 04:00 candle (${px(price)}) and no reference, and sends nothing`)
  const found = await k.pass(day, '05:00')
  const text = found.msgs[0] ?? ''
  const ref = await repos.ibRefPriceRepo.get(CN, day)
  const fixed = await partsOf(k, day)
  c.ok(found.counts.sent === 1 && found.msgs.length === 1 && text.startsWith(t('ib-orders-head', 'en', { name: CN_NAME, ticker: CN, date: day, cycle: 1 }) + '\n')
    && text.includes(t('ib-ref-premarket', 'en', { price: px(price) })) && !/provisional/i.test(text),
  `the 05:00 pass finds the ended candle and sends the orders on ${px(price)}`)
  await checkOnBooks(k, day, text, books)
  c.ok(same((await sentOf(k, day)).find((o) => o.kind === 'take-profit')?.remarks, ['above-range']), "the take-profit's price is above the range of that reference, and the stored order says so")
  const stamps = (await repos.ibDayLogRepo.listForDate(id, day)).filter((r) => r.kind === 'morning' || r.kind === 'resend').map((r) => r.at)
  c.ok(ref?.price === price && ref.source === 'premarket' && ref.pricedAt === slot(day, '04:30') && same((await k.sentRows(day)).map((r) => r.kind), ['morning'])
    && same(stamps, [slot(day, '05:00')]) && (await repos.ibHoldRepo.listForRun(id)).length === 0
    && fixed.length === 2 && fixed.every((p) => p.fixedAt === slot(day, '05:00') && p.price?.price === price && p.price.source === 'premarket' && p.price.at === slot(day, '04:30')),
  "the reference is stored as premarket, priced at the candle's end; the day has one morning row and both parts stamped 05:00 New York with that price, source and moment, and the day hold is gone")
  const again = await k.pass(day, '06:00')
  c.ok(again.counts.sent === 0 && again.msgs.length === 0 && (await k.sentRows(day)).length === 1, 'the 06:00 pass sends nothing: the day was served and the reference is stored')
  const log = (await k.log()).filter((e) => e.tradeDate === day && (e.kind === 'skipped' || e.kind === 'morning'))
  const checks = await Promise.all(log.map((e) => k.get(`/ib/runs/${id}/log/${e.id}/check`)))
  c.ok(log.length === 2 && checks.every((r) => r.same === true), 'the log check of both rows (the skipped row and the morning row) answers same')
  k.clock(day, '09:00')
  const d = await k.detail()
  c.ok(d.plan.provisional === false && d.plan.ref.source === 'premarket' && d.plan.ref.price === price.toString() && d.sent === 'same', 'at 09:00 the plan is final on that price and the orders stand as sent')
  await k.closeDay(day)
}

// ---- day 12: paused through the morning, then a stored candle ------------------------------------------------------------------------------------
async function pausedWithCandles(k: CandlesKit): Promise<void> {
  const { c, repos } = k
  const id = k.state.id
  const day = S(12)
  k.clock(day, '04:00')
  c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'paused' })).status === 200, 'PATCH paused before the 04:30 job -> 200')
  const pass = await k.pass(day, '04:30')
  c.ok(pass.counts.sent === 0 && pass.msgs.length === 1 && pass.msgs[0] === pausedLine(2) && (await k.sentRows(day)).length === 0 && (await repos.ibRefPriceRepo.get(CN, day)) === null,
    `the paused run is sent no orders and has no reference price; the paused line is the only message: ${JSON.stringify(pass.counts)}`)
  // The run of 04:33 on the kit's clock is at 05:33 New York: the 04:00, 04:30 and 05:00 candles have ended.
  k.candle(day, '04:00', usd('9.40'), 940)
  k.candle(day, '05:00', usd('9.25'), 925)
  const stored = await k.collect(day, '04:33')
  const bars = await repos.priceBarRepo.barsOn(CN, [day])
  c.ok(stored.counts.stored === 1 && stored.msgs.length === 0 && bars.some((b) => b.startAt === slot(day, '05:00') && b.close === usd('9.25')) && (await repos.ibRefPriceRepo.get(CN, day)) === null,
    "the 04:33 run stores the candles of the paused run's ticker, no reference, and sends nothing")
  k.clock(day, '07:15')
  c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })).status === 200, 'PATCH active at 07:15 -> 200')
  const late = await k.detail()
  c.ok(late.plan.blocked === 'no-price' && late.plan.orders.length === 0 && late.plan.ref === null && late.plan.provisional === false && late.sent === 'none' && (await partsOf(k, day)).length === 0,
    'resumed at 07:15, the plan is blocked no-price: no orders, no part, no reference')
  const found = await k.pass(day, '07:30', true)
  const ref = await repos.ibRefPriceRepo.get(CN, day)
  const refLine = t('ib-ref-premarket', 'en', { price: px(usd('9.25')) })
  const final = await k.detail()
  c.ok(found.counts.sent === 1 && found.msgs.length === 1 && found.msgs[0]!.includes(refLine) && ref?.price === usd('9.25') && ref.source === 'premarket' && ref.pricedAt === slot(day, '05:30')
    && final.plan.provisional === false && final.plan.ref.source === 'premarket' && final.plan.ref.price === usd('9.25').toString() && final.sent === 'same',
    `the 07:30 pass sends the orders on the newest ended candle, ${px(usd('9.25'))} of 05:00 New York (premarket), not the 04:00 one`)
  k.clock(day, '09:00')
  const parts = await partsText(k, day)
  const webBefore = k.httpSent.length
  const resend = await k.send('POST', `/ib/runs/${id}/resend`)
  const body = await jsonOf(resend)
  const web = k.web(webBefore)
  c.ok(resend.status === 200 && body.sent === true && web.length === 1 && web[0]!.includes(refLine) && !/provisional/i.test(web[0]!) && (await partsText(k, day)) === parts,
    `POST /resend -> the stored orders go out once more, on the candle's reference: ${web[0]?.split('\n').find((l) => l.includes(px(usd('9.25'))))}`)
  c.ok((await k.sentRows(day)).map((r) => r.kind).join() === 'morning,resend' && (await k.detail()).sent === 'same', 'the day has its morning row and one resend row, and the orders stand as sent')
}

// ---- day 13: paused through the morning, then the provider's price ----------------------------------------------------------------------------------
async function pausedWithProviderPrice(k: CandlesKit): Promise<void> {
  const { c, repos } = k
  const id = k.state.id
  const day = S(13)
  await k.closeDay(S(12))
  k.clock(day, '04:00')
  c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'paused' })).status === 200, 'PATCH paused before the 04:30 job on day 13 -> 200')
  const pass = await k.pass(day, '04:30')
  c.ok(pass.counts.sent === 0 && pass.msgs.length === 1 && pass.msgs[0] === pausedLine(3) && (await k.sentRows(day)).length === 0 && (await repos.ibRefPriceRepo.get(CN, day)) === null,
    `day 13: the paused run is sent no orders and has no reference price; the paused line is the only message: ${JSON.stringify(pass.counts)}`)
  k.clock(day, '06:00')
  c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })).status === 200, 'PATCH active at 06:00 -> 200')
  const before = await k.detail()
  c.ok(before.plan.blocked === 'no-price' && before.plan.date === day && before.plan.orders.length === 0 && before.plan.ref === null && before.sent === 'none' && (await partsOf(k, day)).length === 0
    && (await repos.ibRefPriceRepo.get(CN, day)) === null,
  'at 06:00 the plan is blocked no-price: no orders, no part, no reference is stored and nothing was sent')

  const found = await k.pass(day, '07:00', true)
  const stored = await repos.ibRefPriceRepo.get(CN, day)
  const refLine = t('ib-ref-premarket', 'en', { price: px(usd('9.10')) })
  c.ok(found.counts.sent === 1 && found.msgs.length === 1 && found.msgs[0]!.includes(refLine) && stored?.price === usd('9.10') && stored.source === 'premarket',
    `the 07:00 pass stores the provider's pre-market price ${px(usd('9.10'))} as the day's reference (premarket) and sends the orders`)
  const final = await k.detail()
  c.ok(final.plan.provisional === false && final.plan.ref.source === 'premarket' && final.plan.ref.price === usd('9.10').toString() && final.sent === 'same' && (await k.sentRows(day)).length === 1,
    'the plan is final on that price and the orders are sent: the run page says so')

  const second = await k.pass(day, '07:30', true)
  c.ok(second.counts === 'idle' && second.msgs.length === 0 && same(await repos.ibRefPriceRepo.get(CN, day), stored) && (await k.sentRows(day)).length === 1,
    'the 07:30 pass finds every run served: a stored reference is never replaced, and nothing is sent')

  k.clock(day, '09:00')
  const parts = await partsText(k, day)
  const webBefore = k.httpSent.length
  const resend = await k.send('POST', `/ib/runs/${id}/resend`)
  const web = k.web(webBefore)
  c.ok(resend.status === 200 && (await jsonOf(resend)).sent === true && web.length === 1 && web[0]!.includes(refLine) && !/provisional/i.test(web[0]!) && (await partsText(k, day)) === parts,
    `POST /resend -> the stored orders go out once more, on the provider's price: ${web[0]?.split('\n').find((l) => l.includes(px(usd('9.10'))))}`)
  c.ok((await k.sentRows(day)).map((r) => r.kind).join() === 'morning,resend' && (await k.detail()).sent === 'same', 'the day has its morning row and one resend row, and the orders stand as sent')
}
