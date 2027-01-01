/**
 * The Infinite Buying candles step, days 5 to 8 (e2e-ib-candles.ts has the first four):
 *   day 5   a take-profit fill typed on a day whose take-profit is assumed early: the day says `booked`, the sale counts once, no second line
 *   day 6   a settle of the day before at 11:00 changes the books: the orders sent stay, with one plain notice, and the stored take-profit, reached
 *           at 10:00, stays assumed; on day 7 the orders are on the new books, a waiting screenshot row at that price is as expected, and its press
 *           is stored before the close
 *   day 7   no candle is stored (the collector does not run): the take-profit is judged by the day's high, as before this change
 *   day 8   the owner settled the day with a typed buy, and the candles show the take-profit reached: the settled line, and no figure moves
 */
import { formatUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { ibOrdersBlocks } from '../apps/server/src/wire/ib-status'
import { jsonOf } from './e2e-ctx'
import { at, pendingOf, pressRow, readFill, upload } from './e2e-ib-capture-kit'
import { partsOf, sentOf } from './e2e-ib-assumed-kit'
import { CN, S, afterBuys, checkOnBooks, dayOf, morningOf, netShares, nothing, px, proceeds, same, settledLine, startOf, toldLine, tpOf, tpRow, type Books, type CandlesKit, type TpOrder } from './e2e-ib-candles-kit'
import { booksChanged, partsText } from './e2e-ib-day-kit'
import { row } from './e2e-ib-kit'

export async function checkCandlesMore(k: CandlesKit): Promise<void> {
  await typedTakeProfit(k)
  const sold = await booksChangeDuringTheDay(k)
  await noCandles(k, sold)
  await settledDay(k)
}

const seenLine = (o: { shares: number; price: bigint }, time: string): string =>
  t('ib-assumed-filled-seen', 'en', { side: t('ib-side-sell', 'en'), type: t('ib-type-limit', 'en'), shares: o.shares, price: px(o.price), kind: t('ib-kind-take-profit', 'en'), time, session: t('ib-session-regular', 'en') })

// ---- day 5: a take-profit fill typed on a day that is early --------------------------------------------------------------------------------------
async function typedTakeProfit(k: CandlesKit): Promise<void> {
  const { c } = k
  const day = S(5)
  const id = k.state.id
  const { tp } = await morningOf(k, day, 'day 5')
  await k.collect(day, '04:33')
  k.candle(day, '10:00', tp.price)
  const told = await k.collect(day, '10:33')
  c.ok(same(told.msgs, [toldLine(tp.price, tp.shares, '10:00', 'regular')]), 'the 10:33 run tells once: the take-profit is assumed early')
  const d1 = await k.detail()
  c.ok(d1.plan.early.length === 1 && d1.plan.early[0].why === 'assumed', 'plan.early: the day is assumed')

  k.clock(day, '10:45')
  const since = await k.mark()
  const typed = await k.send('POST', `/ib/runs/${id}/fills`, { side: 'sell', shares: tp.shares, price: formatUsd(tp.price), filledOn: day, orderKind: 'take-profit' })
  c.ok(typed.status === 201 && nothing(await since()), `POST /fills sell ${tp.shares} sh @ ${formatUsd(tp.price)} (take-profit) dated ${day} -> 201, and a typed fill sends nothing`)
  const d2 = await k.detail()
  c.ok(d2.plan.early.length === 1 && d2.plan.early[0].why === 'booked' && d2.plan.early[0].order.price === tp.order.price, `plan.early now says booked: ${d2.plan.early[0]?.why}`)
  c.ok(d2.books.shares === d1.books.shares && d2.books.cashCents === d1.books.cashCents && d2.pendingCount === d1.pendingCount && d2.sent === 'same',
    'the sale is counted once: the booked fill stands in for the assumed one, no figure moves')
  const fill = (await k.fills()).filter((f) => f.filledOn === day)
  c.ok(fill.length === 1 && fill[0].source === 'manual' && fill[0].orderKind === 'take-profit' && fill[0].dayPart === 'before-close' && fill[0].orderPrice === null,
    'the typed take-profit fill of a normal take-profit is stored before the close')
  const later = await k.collect(day, '11:03')
  c.ok(later.msgs.length === 0 && same((await k.detail()).books, d2.books), 'the 11:03 run: no second line, no second sale')

  await k.closeDay(day)
  const d3 = await k.detail()
  const a = dayOf(d3, day)
  c.ok(tpRow(a).outcome === 'booked' && tpRow(a).place === null && d3.plan.early.length === 0 && d3.pendingCount === 1 && a.rows.some((r: any) => r.outcome === 'filled' && r.kind !== 'take-profit'),
    "after the close the day is assumed for its buys alone; the take-profit row reads booked")
  c.ok(d3.books.shares === d2.books.shares + netShares(a), 'the books count the sale once, beside the buys at the close')
}

// ---- day 6: the books change during the day; the orders sent stay ------------------------------------------------------------------------
async function booksChangeDuringTheDay(k: CandlesKit): Promise<{ price: bigint; shares: number; books: Books }> {
  const { c } = k
  const day = S(6)
  const id = k.state.id
  const { tp: first } = await morningOf(k, day, 'day 6')
  await k.collect(day, '04:33')
  k.candle(day, '10:00', first.price)
  const told = await k.collect(day, '10:33')
  c.ok(same(told.msgs, [toldLine(first.price, first.shares, '10:00', 'regular')]), `the 10:33 run tells once: ${first.shares} sh at ${px(first.price)}`)
  const d1 = await k.detail()

  // 11:00: day 5 is settled by hand with its buys at 9.50 instead of 9.00: the average rises and so does the take-profit price
  k.clock(day, '11:00')
  const buys = dayOf(d1, S(5)).rows.filter((r: any) => r.outcome === 'filled' && r.side === 'buy')
  const parts = await partsText(k, day)
  const since = await k.mark()
  const edit = await k.send('PUT', `/ib/runs/${id}/assumed/${S(5)}`, { fills: buys.map((r: any) => ({ side: 'buy', shares: r.shares, price: '9.50', orderKind: r.kind })) })
  const body = await jsonOf(edit)
  const d2 = await k.detail()
  const second = tpOf(d2)
  c.ok(edit.status === 201 && body.orders === 'differ' && second.price > first.price && second.shares === first.shares, `PUT /assumed/${S(5)} -> differ: the plan's take-profit goes from ${px(first.price)} to ${px(second.price)}, same shares`)
  const notice = await since()
  c.ok(same(notice.web, [booksChanged(k, day)]) && notice.msgs.length === 0 && notice.rows === 1, `one message, the plain notice, and no orders message: ${JSON.stringify(notice.web)}`)
  c.ok((await partsText(k, day)) === parts && same((await sentOf(k, day)).find((o) => o.kind === 'take-profit'), first.order), `the stored parts are unchanged: the day's take-profit stays ${first.shares} sh at ${px(first.price)}`)
  const [block] = await ibOrdersBlocks(k.repos, 'en', day, day)
  const assumed = `Today's take-profit (${first.shares} @ ${px(first.price)}) is already assumed filled: the price was reached in the half hour from 10:00 New York (regular session). Place the take-profit below only if that order did not fill.`
  c.ok(block!.split('\n').includes(assumed) && block!.includes(row('sell', 'limit', 'take-profit', first.shares, first.price)) && !block!.includes(row('sell', 'limit', 'take-profit', second.shares, second.price)),
    "/orders lists the stored take-profit, not the plan's new one, and says that it is already assumed filled, with its half hour")
  c.ok(same(await k.sentRows(day), [{ kind: 'morning', tp: first.price }]) && (await k.log()).filter((e) => e.tradeDate === day && e.kind === 'changed').length === 1 && d2.sent === 'differs',
    "the day's log has the morning row and one changed row, no resend row, and the run page says the orders differ")
  const stamps = (await k.repos.ibDayLogRepo.listForDate(id, day)).filter((r) => r.kind === 'morning' || r.kind === 'changed').map((r) => r.at)
  const sentAt = Date.parse(`${day}T09:30:00Z`) / 1000
  c.ok(same(stamps, [sentAt, Date.parse(`${day}T16:00:00Z`) / 1000]) && (await partsOf(k, day)).every((p) => p.fixedAt === sentAt),
    "both writers (the job at 04:30 and the HTTP route at 11:00) stamped their rows with the clock they planned with: the rows and the parts carry the story's clock, the moments the windows start from")
  c.ok(same(d2.plan.early, [{ date: day, order: first.order, seen: { by: 'candle', at: startOf(day, '10:00'), session: 'regular' }, place: 'before-close', why: 'assumed' }]),
    "the stored take-profit, reached at 10:00, stays assumed (its order, not the new one)")
  c.ok(d2.books.shares === d1.books.shares && d2.pendingCount === d1.pendingCount - 1, 'the sale still fits and is counted once; day 5 is settled')
  c.ok((await k.collect(day, '11:03')).msgs.length === 0, 'the 11:03 run tells nothing: the line was told once for the day')

  await k.closeDay(day)
  const d3 = await k.detail()
  const a = dayOf(d3, day)
  const tps = a.rows.filter((r: any) => r.kind === 'take-profit')
  c.ok(tps.length === 1 && tps[0].price === first.order.price && tps[0].outcome === 'filled' && tps[0].place === 'before-close' && d3.pendingCount === 1,
    "the assumed day has one take-profit: the stored one, assumed filled before the close")
  return { price: first.price, shares: first.shares, books: afterBuys(d2.books, a.rows) }
}

// ---- day 7: the waiting row is as expected; no candle of the day is stored -----------------------------------------------------------------------
async function noCandles(k: CandlesKit, sold: { price: bigint; shares: number; books: Books }): Promise<void> {
  const { c } = k
  const day = S(7)
  const id = k.state.id
  const morning = await k.pass(day, '04:30')
  c.ok(morning.counts.sent === 1 && morning.msgs.length === 1 && morning.msgs[0]!.includes(seenLine(sold, '10:00')), `the morning explains day 6 line by line, with the half hour of the take-profit: ${seenLine(sold, '10:00')}`)
  await checkOnBooks(k, day, morning.msgs[0]!, sold.books)

  // a screenshot row at the price of day 6's take-profit
  const order = { side: 'sell', type: 'limit', kind: 'take-profit', price: sold.price, shares: sold.shares, remarks: [] } as unknown as TpOrder & { price: bigint }
  const read = { ...readFill(order as never, S(6), formatUsd(sold.price), sold.shares), ticker: CN, orderPrice: at(sold.price) }
  await upload(k, [read], 'ibcn-day-6')
  const [waiting] = await pendingOf(k)
  c.ok(waiting.label === 'as-expected' && waiting.order.kind === 'take-profit' && waiting.order.price === sold.price.toString() && waiting.order.outcome === 'filled' && waiting.dupPrice === null,
    `the waiting row at the price of the stored take-profit is as expected: ${waiting?.label}`)
  const before = await k.detail()
  const confirmSince = await k.mark()
  const known = new Set((await k.fills()).map((f) => f.id))
  const confirm = await pressRow(k, waiting.id)
  const confirmed = await jsonOf(confirm)
  const fill = (await k.fills()).find((f) => !known.has(f.id))
  c.ok(confirm.status === 200 && confirmed.days[0].status === 'done' && confirmed.days[0].booked === 1 && confirmed.orders === null && nothing(await confirmSince()) && fill.source === 'capture' && fill.orderKind === 'take-profit' && fill.dayPart === 'before-close' && String(fill.orderPrice) === sold.price.toString(),
    'a press of the row: stored as a capture fill of the take-profit, before the close (the place of the order it answers), with its order price, and nothing is sent (the stand-in fill changes no order)')
  const after = await k.detail()
  c.ok(same(after.books, before.books) && after.pendingCount === before.pendingCount && after.waitingCount === 0, 'the take-profit stands as booked: no figure moves')

  // no candle is stored for the day: the collector does not run, and the day's high decides when the close is stored
  const tp = tpOf(after)
  k.HIGH[day] = formatUsd(tp.price)
  const evening = await k.closeDay(day)
  const d = await k.detail()
  const a = dayOf(d, day)
  c.ok(evening.stored === 1 && (await k.repos.priceBarRepo.barsOn(CN, [day])).length === 0 && d.plan.early.length === 0, 'no candle of the day is stored, and nothing is early')
  c.ok(tpRow(a).outcome === 'filled' && tpRow(a).place === 'before-close' && same(tpRow(a).seen, { by: 'day-high' }) && a.high === tp.price.toString() && !(await k.notified(day, 'take-profit')),
    "judged by the day's high as before this change: filled before the close, seen by the day's high, no line told")
  const settleSince = await k.mark()
  const settle = await jsonOf(await k.send('POST', `/ib/runs/${id}/assumed`, { through: day }))
  const stored = (await k.fills()).filter((f) => f.filledOn === day)
  c.ok(settle.days.map((x: any) => x.date).includes(day) && nothing(await settleSince()) && stored[0].orderKind === 'take-profit' && stored[0].dayPart === 'before-close' && stored[0].source === 'assumed', `"Filled as assumed" stores the day's sale before the close: ${JSON.stringify(settle.days)}`)
}

// ---- day 8: a settled day, told but unchanged ----------------------------------------------------------------------------------------------------
async function settledDay(k: CandlesKit): Promise<void> {
  const { c } = k
  const day = S(8)
  const { tp } = await morningOf(k, day, 'day 8')
  const first = await k.collect(day, '04:33')
  c.ok(same(first.counts.gained, { [CN]: [S(6), S(7)] }) && first.msgs.length === 0, 'the 04:33 run fills in the afternoons of days 6 and 7, and sends nothing: the orders are the same')
  k.clock(day, '09:00')
  const typedSince = await k.mark()
  const typed = await k.send('POST', `/ib/runs/${k.state.id}/fills`, { side: 'buy', shares: 5, price: '9.00', filledOn: day })
  c.ok(typed.status === 201 && nothing(await typedSince()), 'POST /fills buy 5 sh @ 9.00 dated day 8 -> 201, nothing sent: the owner settles the day with a fill of another kind')
  const d1 = await k.detail()
  k.candle(day, '10:00', tp.price)
  const told = await k.collect(day, '10:33')
  c.ok(same(told.msgs, [settledLine(tp.price, '10:00', 'regular', day)]), `the 10:33 run tells the settled line, exactly: ${told.msgs[0]}`)
  const d2 = await k.detail()
  c.ok(d2.plan.early.length === 0 && same(d2.books, d1.books) && d2.pendingCount === d1.pendingCount && d2.sent === 'same', 'nothing is assumed: no early day, no figure moves, the orders stand')
  c.ok((await k.collect(day, '11:03')).msgs.length === 0 && await k.notified(day, 'take-profit'), 'the 11:03 run tells nothing; ib_day_notices has the day')
  await k.closeDay(day)
  const d3 = await k.detail()
  c.ok(dayOf(d3, day) === undefined && !(await k.fills()).some((f) => f.filledOn === day && f.side === 'sell'), 'the day stays settled: no assumed day, no sale')
}
