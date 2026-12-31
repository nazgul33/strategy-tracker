/**
 * The Infinite Buying candles step, days 9 to 13 (e2e-ib-candles.ts and e2e-ib-candles-more.ts have the earlier days):
 *   day 9, 10  a past day that gains candles: day 9's collector runs stop at 10:33, so its afternoon (a 14:00 candle that reaches the take-profit) is a hole
 *              the next morning's 04:33 run fills in; the orders of day 10, sent at 04:30 on the old judgement, are sent again once, saying that they
 *              replace the earlier ones; a second run sends nothing
 *   day 11     the 04:30 request had no price, so the orders go out provisional on the last close and nothing is stored; the 04:00 candle the 04:33
 *              run stores (below the take-profit's acceptance line, so that the lines differ) is the reference, and one message replaces the
 *              provisional orders; the 05:00 pass sends nothing, the log check of both rows is same, the plan at 09:00 is final
 *   day 12     the run is paused through the morning: the 04:30 pass sends only the paused line (2 days to settle); the 04:33 run stores the
 *              04:00 candle as the reference and sends nothing; resumed at 07:15
 *              the plan is final at once on it (`premarket`), and "Resend" sends the orders on it
 *   day 13     the run is paused through the morning (the 04:30 pass sends only the paused line, 3 days to settle) and resumed at 06:00 (no
 *              orders sent, the plan provisional, no candle stored): the button
 *              "Try fetching the current price" (`POST /reference`) asks the provider for splits as a pass does, stores the pre-market price the
 *              fake has (`stored`, nothing sent, the plan final with the orders not sent), answers `final` the second time, and "Resend" then
 *              sends the orders once. The story's HTTP deps get `fetchPriceOfToday` for the step's length only.
 */
import { renderIbPausedDay } from '../packages/telegram/src/ib'
import { t } from '../packages/telegram/src/i18n'
import { jsonOf } from './e2e-ctx'
import { CN, CN_NAME, S, dayOf, morningOf, nothing, px, same, startOf, tpOf, tpRow, usd, type CandlesKit } from './e2e-ib-candles-kit'
import { checkClosePendingBook } from './e2e-ib-candles-pending'
import { row } from './e2e-ib-kit'

export async function checkCandlesEnd(k: CandlesKit): Promise<void> {
  await pastDayGains(k)
  await referencePrices(k)
  await fetchReference(k)
  await checkClosePendingBook(k)
  const { c, provider } = k
  c.ok(provider.violations.length === 0 && provider.requests.some((r) => r.interval === '30m'), `every request of the story asked for events=splits, and every candles request for includePrePost=true (${provider.requests.length} requests)`)
  c.ok((await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })).status === 200, `the run of ${CN} is closed`)
}

const pausedLine = (days: number): string => renderIbPausedDay({ name: CN_NAME, ticker: CN, days }, 'en')
const uncertainLine = (o: { shares: number; price: bigint }): string =>
  t('ib-assumed-uncertain', 'en', { side: t('ib-side-sell', 'en'), type: t('ib-type-limit', 'en'), shares: o.shares, price: px(o.price), kind: t('ib-kind-take-profit', 'en') })
const seenLine = (o: { shares: number; price: bigint }, time: string): string =>
  t('ib-assumed-filled-seen', 'en', { side: t('ib-side-sell', 'en'), type: t('ib-type-limit', 'en'), shares: o.shares, price: px(o.price), kind: t('ib-kind-take-profit', 'en'), time, session: t('ib-session-regular', 'en') })

// ---- days 9 and 10: a past day gains candles ----------------------------------------------------------------------------------------------------
async function pastDayGains(k: CandlesKit): Promise<void> {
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

  // day 10: the morning's orders are made on that judgement; the 04:33 run fills the hole in, the sale is assumed, the orders change
  const morning = await k.pass(day, '04:30')
  const dBefore = await k.detail()
  const before = tpOf(dBefore)
  c.ok(morning.counts.sent === 1 && morning.msgs[0]!.includes(uncertainLine(tp)), `the 04:30 orders of day 10 explain day 9: ${uncertainLine(tp)}`)
  const run = await k.collect(day, '04:33')
  const d2 = await k.detail()
  const after = tpOf(d2)
  const text = run.msgs[0] ?? ''
  c.ok(same(run.counts.gained, { [CN]: [hole] }) && run.msgs.length === 1, `the 04:33 run fills in day 9's afternoon and sends one message: ${JSON.stringify(run.counts.gained)}`)
  c.ok(text.startsWith(t('ib-orders-head', 'en', { name: CN_NAME, ticker: CN, date: day, cycle: 1 })) && text.includes('These replace the orders sent earlier today.'), 'it is the orders message, and it says that it replaces the earlier orders')
  c.ok(text.includes(t('ib-assumed-day', 'en', { date: hole, close: px(usd('9.00')) })) && text.includes(seenLine(tp, '14:00')), `day 9 is explained with the half hour the take-profit was reached in: ${seenLine(tp, '14:00')}`)
  // the sale counts once: the plan holds exactly what the first plan held less the shares of day 9's take-profit, and the new take-profit is what is left after the quarter
  const left = dBefore.plan.shares - tp.shares
  c.ok(d2.plan.shares === left && after.shares === left - Math.floor(left / 4) && d2.books.shares === dBefore.books.shares - tp.shares
    && text.includes(row('sell', 'limit', 'take-profit', after.shares, after.price)) && !text.includes(row('sell', 'limit', 'take-profit', before.shares, before.price)),
    `the sale is counted once: ${dBefore.plan.shares} sh - ${tp.shares} sold = ${left} sh, so the take-profit is ${after.shares} sh (it was ${before.shares}) and the message has the new order only`)
  c.ok(same(await k.sentRows(day), [{ kind: 'morning', tp: before.price }, { kind: 'resend', tp: after.price }]) && d2.sent === 'same' && !(await k.notified(day, 'settle-waiting')),
    "the day's log has the morning row and one resend row; the orders stand as sent; the waiting message was not needed")
  const second = await k.collect(day, '05:03')
  c.ok(second.msgs.length === 0 && second.counts.gained === undefined && (await k.sentRows(day)).length === 2, 'a second run gains nothing and sends nothing')

  await k.collect(day, '10:33')
  k.clock(day, '10:40')
  const since = await k.mark()
  const press = await jsonOf(await k.send('POST', `/ib/runs/${id}/assumed`, { through: hole }))
  const fills = (await k.fills()).filter((f) => f.filledOn === hole)
  const d3 = await k.detail()
  c.ok(press.days[0].date === hole && press.resent === false && nothing(await since()) && fills[0].orderKind === 'take-profit' && fills[0].dayPart === 'before-close' && fills[0].source === 'assumed' && d3.pendingCount === d2.pendingCount - 1,
    '"Filled as assumed" for day 9 stores the sale before the close and sends nothing')
  await k.closeDay(day)
}

const slot = (date: string, hhmm: string): number => Date.parse(startOf(date, hhmm)) / 1000

// ---- days 11 and 12: the reference price ---------------------------------------------------------------------------------------------------------------
async function referencePrices(k: CandlesKit): Promise<void> {
  const { c, repos } = k
  const id = k.state.id

  // day 11: the request of the 04:30 pass has no price: the orders go out provisional on the last close and nothing is stored; the 04:00 candle that
  // the 04:33 run stores is the reference, and the provisional orders are replaced (the take-profit's price is above the range of the new reference)
  const gained = S(11)
  const job = await k.pass(gained, '04:30')
  const d0 = await k.detail()
  c.ok(job.counts.sent === 1 && job.msgs.length === 1 && job.msgs[0]!.includes(`Reference price: ${px(usd('9.00'))} (the last close, provisional)`) && job.msgs[0]!.includes('Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent by themselves; after that, the run page shows the new orders and "Resend to Telegram" sends them.')
    && d0.plan.provisional === true && d0.plan.ref.source === 'provisional-close' && (await repos.ibRefPriceRepo.get(CN, gained)) === null,
  `the 04:30 request had no price: the orders go out provisional on the last close ${px(usd('9.00'))} and no reference is stored`)
  const cents = Number(tpOf(d0).price * 10n / 13n / 100n) - 5
  k.candle(gained, '04:00', BigInt(cents) * 100n, cents)
  const run = await k.collect(gained, '04:33')
  const lines = (run.msgs[0] ?? '').split('\n')
  const ref = await repos.ibRefPriceRepo.get(CN, gained)
  c.ok(same(run.counts.gained, { [CN]: [S(10)] }) && run.msgs.length === 1 && lines[0] === t('ib-orders-head', 'en', { name: CN_NAME, ticker: CN, date: gained, cycle: 1 })
    && lines[1] === 'These replace the orders sent earlier today.' && lines[2] === 'The earlier orders used the last close because no pre-market price was available; these use the pre-market price.'
    && run.msgs[0]!.includes(t('ib-ref-premarket', 'en', { price: px(BigInt(cents) * 100n) })) && !run.msgs[0]!.includes('Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent by themselves; after that, the run page shows the new orders and "Resend to Telegram" sends them.'),
  `the 04:33 run stores the 04:00 candle (${px(BigInt(cents) * 100n)}) as the reference and sends one message that replaces the provisional orders`)
  const sent = await k.sentRows(gained)
  const stamps = (await repos.ibDayLogRepo.listForDate(id, gained)).filter((r) => r.kind === 'morning' || r.kind === 'resend').map((r) => r.at)
  c.ok(ref?.price === BigInt(cents) * 100n && ref.source === 'premarket' && sent.map((r) => r.kind).join() === 'morning,resend' && stamps.length === 2 && stamps[1] === slot(gained, '04:33'),
    "the reference is stored as premarket; the day has a morning row and a resend row, the resend stamped 04:33 New York")
  const again = await k.pass(gained, '05:00')
  c.ok(again.counts.sent === 0 && again.msgs.length === 0 && (await k.sentRows(gained)).length === 2, 'the 05:00 pass sends nothing: the day was served and the reference is stored')
  const log = (await k.log()).filter((e) => e.tradeDate === gained && (e.kind === 'morning' || e.kind === 'resend'))
  const checks = await Promise.all(log.map((e) => k.get(`/ib/runs/${id}/log/${e.id}/check`)))
  c.ok(log.length === 2 && checks.every((r) => r.same === true), 'the log check of both rows (the provisional morning row and the resend row) answers same: each is judged by its own reference')
  k.clock(gained, '09:00')
  const d = await k.detail()
  c.ok(d.plan.provisional === false && d.plan.ref.source === 'premarket' && d.plan.ref.price === (BigInt(cents) * 100n).toString() && d.sent === 'same', 'at 09:00 the plan is final on that price and the orders stand as sent')
  await k.closeDay(gained)

  // day 12: paused through the morning, so no pass planned it and no reference is stored
  const day = S(12)
  k.clock(day, '04:00')
  c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'paused' })).status === 200, 'PATCH paused before the 04:30 job -> 200')
  const pass = await k.pass(day, '04:30')
  c.ok(pass.counts.sent === 0 && pass.msgs.length === 1 && pass.msgs[0] === pausedLine(2) && (await k.sentRows(day)).length === 0 && (await repos.ibRefPriceRepo.get(CN, day)) === null,
    `the paused run is sent no orders and has no reference price; the paused line is the only message: ${JSON.stringify(pass.counts)}`)
  k.candle(day, '04:00', usd('9.25'), 925)
  const stored = await k.collect(day, '04:33')
  const storedRef = await repos.ibRefPriceRepo.get(CN, day)
  c.ok(stored.counts.stored === 1 && stored.msgs.length === 0 && storedRef?.price === usd('9.25') && storedRef.source === 'premarket',
    "the 04:33 run stores the 04:00 candle as the reference of the paused run's ticker and sends nothing")
  k.clock(day, '07:15')
  c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })).status === 200, 'PATCH active at 07:15 -> 200')
  const late = await k.detail()
  c.ok(late.plan.provisional === false && late.plan.ref.source === 'premarket' && late.plan.ref.price === usd('9.25').toString() && late.sent === 'none',
    `resumed at 07:15, the plan is final at once on ${px(usd('9.25'))} (premarket) and the orders are not sent yet`)
  k.clock(day, '09:00')
  const webBefore = k.httpSent.length
  const resend = await k.send('POST', `/ib/runs/${id}/resend`)
  const body = await jsonOf(resend)
  const web = k.web(webBefore)
  c.ok(resend.status === 200 && body.sent === true && web.length === 1 && web[0]!.includes(t('ib-ref-premarket', 'en', { price: px(usd('9.25')) })) && !web[0]!.includes('Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent by themselves; after that, the run page shows the new orders and "Resend to Telegram" sends them.'),
    `POST /resend -> the orders go out once on the candle's reference: ${web[0]?.split('\n').find((l) => l.includes(px(usd('9.25'))))}`)
  c.ok((await k.sentRows(day)).map((r) => r.kind).join() === 'resend' && (await k.detail()).sent === 'same', 'the day has one resend row and the orders stand as sent')
}

// ---- day 13: the button "Try fetching the current price" ----------------------------------------------------------------------------------------------
async function fetchReference(k: CandlesKit): Promise<void> {
  const { c, repos, http } = k
  const id = k.state.id
  const day = S(13)
  const route = `/ib/runs/${id}/reference`
  const fetchPriceOfToday = http.fetchPriceOfToday
  http.fetchPriceOfToday = (ticker, date) => k.deps(date).fetchPriceOfToday!(ticker, date)
  try {
    await k.closeDay(S(12))
    k.clock(day, '04:00')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'paused' })).status === 200, 'PATCH paused before the 04:30 job on day 13 -> 200')
    const pass = await k.pass(day, '04:30')
    c.ok(pass.counts.sent === 0 && pass.msgs.length === 1 && pass.msgs[0] === pausedLine(3) && (await k.sentRows(day)).length === 0 && (await repos.ibRefPriceRepo.get(CN, day)) === null,
      `day 13: the paused run is sent no orders and has no reference price; the paused line is the only message: ${JSON.stringify(pass.counts)}`)
    k.clock(day, '06:00')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })).status === 200, 'PATCH active at 06:00 -> 200')
    const before = await k.detail()
    c.ok(before.plan.provisional === true && before.plan.blocked === null && before.plan.date === day && before.plan.ref.source === 'provisional-close' && before.sent === 'none' && (await repos.ibRefPriceRepo.get(CN, day)) === null,
      'at 06:00 the plan is provisional on the last close, no reference is stored and no orders were sent')

    const since = await k.mark()
    const first = await k.send('POST', route)
    const firstBody = await jsonOf(first)
    const stored = await repos.ibRefPriceRepo.get(CN, day)
    const final = await k.detail()
    c.ok(first.status === 200 && same(firstBody, { outcome: 'stored', resent: false, delivered: false }) && stored?.price === usd('9.10') && stored.source === 'premarket' && nothing(await since()),
      `POST /reference -> { outcome: 'stored', resent: false }: the pre-market price ${px(usd('9.10'))} is stored as the day's reference (premarket), and nothing is sent`)
    c.ok(final.plan.provisional === false && final.plan.ref.source === 'premarket' && final.plan.ref.price === usd('9.10').toString() && final.sent === 'none' && (await k.sentRows(day)).length === 0,
      'the plan is final on that price and the orders are not sent: the run page says so')

    const second = await k.send('POST', route)
    c.ok(second.status === 200 && same(await jsonOf(second), { outcome: 'final', resent: false, delivered: false }) && same(await repos.ibRefPriceRepo.get(CN, day), stored) && nothing(await since()),
      "a second press -> { outcome: 'final', resent: false }: a stored reference is never replaced, and nothing is sent")

    k.clock(day, '09:00')
    const webBefore = k.httpSent.length
    const resend = await k.send('POST', `/ib/runs/${id}/resend`)
    const web = k.web(webBefore)
    c.ok(resend.status === 200 && (await jsonOf(resend)).sent === true && web.length === 1 && web[0]!.includes(t('ib-ref-premarket', 'en', { price: px(usd('9.10')) })) && !web[0]!.includes('Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent by themselves; after that, the run page shows the new orders and "Resend to Telegram" sends them.'),
      `POST /resend -> the orders go out once on the fetched price: ${web[0]?.split('\n').find((l) => l.includes(px(usd('9.10'))))}`)
    c.ok((await k.sentRows(day)).map((r) => r.kind).join() === 'resend' && (await k.detail()).sent === 'same', 'the day has one resend row and the orders stand as sent')
  } finally {
    http.fetchPriceOfToday = fetchPriceOfToday
  }
}
