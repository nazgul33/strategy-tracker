/**
 * The Infinite Buying candles step, the end of day 13: "Edit and book" at 16:30, on the finished day whose close is not stored yet.
 * The take-profit of the day (the orders were sent again by "Resend" at 09:00) is reached in the 10:00 candle, told at 10:33 and counted early. At 16:30 the
 * run page lists that day as `closePendingDay`, its `book` naming every order of the day with what can be told without a close (the
 * take-profit filled by the candle, every other order uncertain); the owner books nothing filled; the early sale stops counting and the figures
 * are the ones before it; the evening close at 17:00 (with the late-bound daily hook of e2e-ctx.ts) sends nothing and moves nothing.
 */
import { nextTradingDay } from '../packages/calendar/src/index'
import { makeDailyChangedHook } from '../apps/server/src/wire/ib-after-closes'
import { e2eDaily, jsonOf, spiedHook } from './e2e-ctx'
import { S, nothing, same, startOf, toldLine, tpOf, type CandlesKit } from './e2e-ib-candles-kit'

type Sent = { kind: string; side: string; type: string; price: string | null; shares: number }

export async function checkClosePendingBook(k: CandlesKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  const day = S(13)
  const d0 = await k.detail()
  const tp = tpOf(d0)
  const sentOrders = (await k.log()).find((e) => e.tradeDate === day && e.kind === 'resend').orders as Sent[]
  c.ok(d0.plan.date === day && d0.plan.early.length === 0 && d0.plan.closePendingDay === null && sentOrders.length > 2 && sentOrders.at(-1)!.kind === 'take-profit',
    `day 13 at 09:00: the orders stand as sent (${sentOrders.map((o) => o.kind).join(', ')}), nothing is early and no day waits for its close`)

  // ---- 10:33: the take-profit is reached in the 10:00 candle and told once --------------------------------------------------------------------
  k.candle(day, '10:00', tp.price)
  const told = await k.collect(day, '10:33')
  c.ok(same(told.msgs, [toldLine(tp.price, tp.shares, '10:00', 'regular')]), `the 10:33 run tells the early sale once: ${told.msgs[0]}`)
  const d1 = await k.detail()
  c.ok(d1.plan.early.length === 1 && d1.plan.early[0].date === day && d1.plan.early[0].why === 'assumed' && d1.books.shares === d0.books.shares - tp.shares,
    `the sale is counted early: ${d0.books.shares} sh -> ${d1.books.shares} sh`)

  // ---- 16:30: the day is over and its close is not stored: the day waits, and its book lists every order ------------------------------------------
  k.clock(day, '16:30')
  const d2 = await k.detail()
  const pending = d2.plan.closePendingDay
  c.ok(d2.plan.date === nextTradingDay(day) && d2.plan.notCountedYet === day && pending?.date === day && pending.close === null && pending.high === null && pending.flag === null && pending.open === false && pending.rows.length === 0,
    `at 16:30 the plan is for ${nextTradingDay(day)} and ${day} is the day whose close is not stored yet: closePendingDay has no close, no high, no flag and no rows`)
  const book = pending.book as any[]
  c.ok(book.length === sentOrders.length && book.every((r, i) => r.kind === sentOrders[i]!.kind && r.side === sentOrders[i]!.side && r.type === sentOrders[i]!.type && r.price === sentOrders[i]!.price && r.shares === sentOrders[i]!.shares),
    `its book lists every order of the day's sent message, in order: ${book.map((r) => `${r.kind} ${r.shares}`).join(', ')}`)
  const sale = book.at(-1)
  c.ok(book.slice(0, -1).every((r) => r.outcome === 'uncertain' && r.fillPrice === null && r.seen === null && r.highReached === false)
    && sale.kind === 'take-profit' && sale.outcome === 'filled' && sale.fillPrice === tp.order.price && sale.place === 'before-close' && same(sale.seen, { by: 'candle', at: startOf(day, '10:00'), session: 'regular' }),
  "without a close every buy and the quarter sell are uncertain; the take-profit is filled, seen in the 10:00 regular candle, before the close")
  c.ok(same(d2.plan.early.map((e: any) => [e.date, e.why]), [[day, 'assumed']]) && same(d2.books, d1.books), 'the early sale is still counted at 16:30: one early day, the books as at 10:33')

  // ---- "Edit and book" with nothing filled: the early sale stops counting -----------------------------------------------------------------------
  const since = await k.mark()
  const put = await k.send('PUT', `/ib/runs/${id}/assumed/${day}`, { fills: [] })
  const body = await jsonOf(put)
  c.ok(put.status === 201 && body.ids.length === 0 && body.orders === null && nothing(await since())
    && same((await k.repos.ibSettledDayRepo.listForRun(id)).map((m) => `${m.tradeDate} ${m.how}`).slice(-1), [`${day} manual`]),
  `PUT /assumed/${day} { fills: [] } -> 201: the day is settled as manual, no fill is stored and nothing is sent`)
  const d3 = await k.detail()
  c.ok(d3.plan.early.length === 0 && d3.plan.closePendingDay === null && d3.plan.notCountedYet === null && same(d3.books, d0.books) && d3.pendingCount === d0.pendingCount && !(await k.fills()).some((f) => f.filledOn === day),
    "the plan's early list has no entry for the day, no day waits for its close, and the books leave the sale out: they are the ones of 09:00")

  // ---- 17:00: the evening close is stored: the booked day does not move ---------------------------------------------------------------------------
  const { hook, calls } = spiedHook(makeDailyChangedHook({ ...k.deps(day), now: k.now }))
  e2eDaily.hook = hook
  try {
    const evening = await k.mark()
    const stored = await k.closeDay(day)
    await hook.idle()
    c.ok(stored.stored === 1 && (await k.repos.priceHistoryRepo.listForTicker(k.ticker)).some((r) => r.tradeDate === day) && calls.join() === `${k.ticker} ${day}` && nothing(await evening()),
      'the evening close of day 13 is stored at 17:00 and reported to the daily hook, which sends no message and writes no log row')
    const d4 = await k.detail()
    c.ok(!d4.plan.assumedDays.some((x: any) => x.date === day) && d4.plan.early.length === 0 && same(d4.books, d3.books) && d4.sent === 'none' && await k.notified(day, 'take-profit'),
      "the day is not assumed: it stays booked as nothing filled, the books are unchanged, and the told line's mark stays (a booked day is not withdrawn)")
  } finally {
    e2eDaily.hook = null
  }
}
