/**
 * Infinite Buying reads the candles, the last step of the Infinite Buying story of the operator e2e: one run on a ticker of its own (IBCN: 20 splits,
 * pool 2000.00, cost 0, compounding off, 98 shares typed on day 1 at 10.00, every close 9.00) over thirteen trading days, through the real HTTP app,
 * the real 04:30, evening and candle jobs (the collector stores every candle over a fake chart endpoint, e2e-ib-candles-kit.ts) and the real
 * routes. The steps are the take-profit judged by the candles, the day's orders that stay as sent when the books change, and the reference price:
 *   day 2   the take-profit is reached in the 10:00 regular candle: the 10:33 run tells once, the run counts the sale at once, the evening close makes
 *           the day an assumed day with the take-profit first, "Filled as assumed" stores it before the close and moves no figure
 *   day 3   reached only in the 17:30 after-hours candle: told once after the close, counted after the close fills, stored after the close
 *   day 4   reached in the 08:00 pre-market candle: early, before the close, booked with "Edit and book"
 *   the days after that are in e2e-ib-candles-more.ts (a typed take-profit fill, a settle that changes the books during the day, a day with no
 *   candles, a settled day) and e2e-ib-candles-end.ts (a past day that gains candles, the reference price).
 * The step's asserts are relative to the run page as it was a moment before (what a sale changes), and exact for the take-profit order, the
 * messages (as the catalogs word them) and the rows of the tables.
 */
import { formatUsd, roundDiv } from '../packages/core/src/money'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { checkCandlesEnd } from './e2e-ib-candles-end'
import { CN, CN_NAME, S, dayOf, makeCandlesKit, morningOf, netShares, nothing, proceeds, px, same, startOf, toldLine, tpRow, type CandlesKit } from './e2e-ib-candles-kit'
import { checkCandlesMore } from './e2e-ib-candles-more'
import { closeOthers } from './e2e-split-calendar-ib'
import type { Pool, Repos } from './e2e-price-bars-kit'

export async function checkIbCandles(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], repos: Repos, pool: Pool): Promise<void> {
  const k = await makeCandlesKit(c, dayDeps, http, sent, repos, pool)
  k.install()
  try {
    await firstDay(k)
    await reachedInTheDay(k)
    await reachedAfterHours(k)
    await reachedInPreMarket(k)
    await checkCandlesMore(k)
    await checkCandlesEnd(k)
  } finally {
    // the clock goes back first, whatever a step did; the clean-up then runs even if the restore threw
    try {
      k.restore()
    } finally {
      await k.cleanup()
    }
  }
}

// ---- day 1: the run, and 98 shares typed by hand -----------------------------------------------------------------------------------------
async function firstDay(k: CandlesKit): Promise<void> {
  const { c } = k
  k.clock(S(1), '04:00')
  await closeOthers(k)
  const created = await k.send('POST', '/ib/runs', { name: CN_NAME, ticker: CN, poolCents: 200_000, splits: 20, compounding: false, costPpm: 0 })
  c.ok(created.status === 201, `POST /api/ib/runs ${CN} (20 splits, pool 2000.00, cost 0) -> 201`)
  k.state.id = ((await jsonOf(created)) as { id: number }).id
  c.ok((await k.repos.ibRunRepo.get(k.state.id))?.assumeFrom === S(1), `the run assumes fills from its start date ${S(1)}`)
  k.clock(S(1), '10:00')
  const typed = await k.send('POST', `/ib/runs/${k.state.id}/fills`, { side: 'buy', shares: 98, price: '10.00', filledOn: S(1) })
  c.ok(typed.status === 201, 'POST /fills buy 98 sh @ 10.00 dated day 1 -> 201: the position the take-profits are made of')
  const evening = await k.closeDay(S(1))
  c.ok(evening.stored === 1 && evening.behind === 0, `the evening job of day 1 stored the close: ${JSON.stringify(evening)}`)
  c.ok((await k.sentRows(S(1))).length === 0 && (await k.detail()).pendingCount === 0, 'no orders were sent on day 1, so nothing is assumed')
}

// ---- day 2: reached in the 10:00 regular candle --------------------------------------------------------------------------------------------
async function reachedInTheDay(k: CandlesKit): Promise<void> {
  const { c } = k
  const day = S(2)
  const { d0, tp } = await morningOf(k, day, 'day 2')

  // the first runs: the 04:33 run stores the morning's candles and reports the earlier days it filled in (nothing is sent: the orders are the same)
  const first = await k.collect(day, '04:33')
  c.ok(first.counts.stored === 1 && first.counts.backfilled === 0 && first.counts.gained?.[CN]?.includes(S(1)) === true && first.msgs.length === 0,
    `the 04:33 run stores the morning (a 5-day fetch), reports day 1 as filled in and sends nothing: ${JSON.stringify(first.counts.gained)}`)
  const back = await k.collect(day, '08:03')
  c.ok(back.counts.backfilled === 1 && back.msgs.length === 0, 'the 08:03 run backfills the ticker (60 days of 30-minute and 730 days of 1-hour candles), no message')

  k.candle(day, '10:00', tp.price)
  const forming = await k.collect(day, '10:03')
  c.ok(forming.msgs.length === 0 && (await k.detail()).plan.early.length === 0, 'the 10:03 run: the 10:00 candle is still forming, nothing is stored of it and nothing is said')

  const told = await k.collect(day, '10:33')
  c.ok(same(told.msgs, [toldLine(tp.price, tp.shares, '10:00', 'regular')]), `the 10:33 run tells once, exactly: ${told.msgs[0]}`)
  const d1 = await k.detail()
  const early = [{ date: day, order: tp.order, seen: { by: 'candle', at: startOf(day, '10:00'), session: 'regular' }, place: 'before-close', why: 'assumed' }]
  c.ok(same(d1.plan.early, early), `plan.early names the candle: ${JSON.stringify(d1.plan.early[0]?.seen)}`)
  c.ok(d1.books.shares === d0.books.shares - tp.shares && d1.books.cashCents === d0.books.cashCents + proceeds(tp.price, tp.shares),
    `the run's figures count the sale at once: ${d0.books.shares} sh -> ${d1.books.shares} sh, cash +${proceeds(tp.price, tp.shares)}c`)
  c.ok(d1.pendingCount === d0.pendingCount && d1.sent === 'same' && same(d1.plan.orders, d0.plan.orders) && d1.plan.shares === d0.plan.shares && d1.plan.t === d0.plan.t,
    "pendingCount is unchanged, today's orders stand as sent and the plan's own figures do not count the sale")
  c.ok(await k.notified(day, 'take-profit'), 'ib_day_notices holds the line told for the run and the day')

  const again = await k.collect(day, '11:03')
  const d2 = await k.detail()
  c.ok(again.msgs.length === 0 && same(d2.plan.early, early) && same(d2.books, d1.books), 'the 11:03 run tells nothing and changes nothing')

  // the evening close makes the day an assumed day: the take-profit is the first fill, the others are at the close
  const evening = await k.closeDay(day)
  const d3 = await k.detail()
  const a = dayOf(d3, day)
  const bought = a.rows.filter((r: any) => r.outcome === 'filled' && r.kind !== 'take-profit')
  c.ok(evening.stored === 1 && d3.plan.early.length === 0 && d3.pendingCount === 1 && a.open === true && a.flag === null, 'the evening close stores the close: the day is an assumed day, no longer early')
  c.ok(tpRow(a).outcome === 'filled' && tpRow(a).place === 'before-close' && tpRow(a).fillPrice === tp.order.price && same(tpRow(a).seen, { by: 'candle', at: startOf(day, '10:00'), session: 'regular' })
    && bought.length > 0 && bought.every((r: any) => r.side === 'buy' && r.place === 'close' && r.seen === null), `the day's rows: the take-profit before the close seen in the 10:00 candle, ${bought.length} buys at the close`)
  c.ok(d3.books.shares === d0.books.shares + netShares(a) && a.rows.filter((r: any) => r.kind === 'take-profit').length === 1, "the sale is counted once, beside the day's buys")

  // "Filled as assumed": the sale is stored before the close, and no figure moves
  const since = await k.mark()
  const press = await k.send('POST', `/ib/runs/${k.state.id}/assumed`, { through: day })
  const body = await jsonOf(press)
  const fills = (await k.fills()).filter((f) => f.filledOn === day)
  c.ok(press.status === 200 && body.days.length === 1 && body.days[0].date === day && body.days[0].fills === fills.length && body.orders === null && nothing(await since()),
    `POST /assumed through ${day} -> ${fills.length} fills, nothing sent: ${JSON.stringify(body)}`)
  c.ok(fills[0].side === 'sell' && fills[0].orderKind === 'take-profit' && fills[0].dayPart === 'before-close' && fills[0].source === 'assumed' && String(fills[0].orderPrice) === tp.order.price
    && fills.slice(1).every((f) => f.side === 'buy' && f.dayPart === 'close' && f.source === 'assumed'), 'the take-profit is the first fill of the day, before the close (day_part), the buys at the close')
  const d4 = await k.detail()
  c.ok(same(d4.books, d3.books) && same(d4.plan.orders, d3.plan.orders) && d4.plan.t === d3.plan.t && d4.pendingCount === 0, 'the books and the plan are the same before and after the press')
  c.ok(same((await k.repos.ibSettledDayRepo.listForRun(k.state.id)).map((m) => `${m.tradeDate} ${m.how}`), [`${day} assumed`]), 'ib_settled_days has the day, how assumed')
}

// ---- day 3: reached only in the 17:30 after-hours candle ---------------------------------------------------------------------------------------
async function reachedAfterHours(k: CandlesKit): Promise<void> {
  const { c } = k
  const day = S(3)
  const { d0, tp } = await morningOf(k, day, 'day 3')
  const first = await k.collect(day, '04:33')
  c.ok(same(first.counts.gained, { [CN]: [S(2)] }) && first.msgs.length === 0, `the 04:33 run reports day 2 as filled in (its afternoon) and sends nothing: the orders are the same`)
  c.ok((await k.collect(day, '10:33')).msgs.length === 0 && (await k.detail()).plan.early.length === 0, 'the 10:33 run: nothing reached, nothing said')

  await k.closeDay(day)
  const d1 = await k.detail()
  c.ok(tpRow(dayOf(d1, day)).outcome === 'uncertain' && tpRow(dayOf(d1, day)).seen === null && d1.pendingCount === 1, 'at the close no stored price reached the take-profit: it is uncertain, counted as not filled')
  c.ok((await k.collect(day, '17:33')).msgs.length === 0, 'the 17:33 run (the 17:00 candle) tells nothing')

  k.candle(day, '17:30', tp.price)
  const told = await k.collect(day, '18:03')
  c.ok(same(told.msgs, [toldLine(tp.price, tp.shares, '17:30', 'post')]), `the 18:03 run tells once after the close, exactly: ${told.msgs[0]}`)
  const d2 = await k.detail()
  const a = dayOf(d2, day)
  c.ok(tpRow(a).outcome === 'filled' && tpRow(a).place === 'after-close' && same(tpRow(a).seen, { by: 'candle', at: startOf(day, '17:30'), session: 'post' }) && d2.pendingCount === 1,
    `the take-profit is assumed filled after the close, seen in the 17:30 candle: ${JSON.stringify(tpRow(a).seen)}`)
  c.ok(d2.books.shares === d0.books.shares + netShares(a) && (await k.collect(day, '18:33')).msgs.length === 0 && await k.notified(day, 'take-profit'), "the sale is counted once, a second run tells nothing, ib_day_notices has the day")

  // The run's average after the day, worked out here from the day's rows by the order the books apply them in (the buys at the close, in the
  // order of the rows, then the sale after the close). A buy makes avg = roundDiv(avg * shares + price * n, shares + n) and shares += n; a sale
  // leaves the average as it is. A sale counted first would leave fewer shares when the buys average in, which gives another average.
  const buys = a.rows.filter((r: any) => r.outcome === 'filled' && r.side === 'buy')
  const averageAfter = (saleFirst: boolean): bigint => {
    let shares = BigInt(d0.books.shares) - (saleFirst ? BigInt(tp.shares) : 0n)
    let avg = BigInt(d0.books.avg)
    for (const r of buys) {
      avg = roundDiv(avg * shares + BigInt(r.fillPrice) * BigInt(r.shares), shares + BigInt(r.shares))
      shares += BigInt(r.shares)
    }
    return avg
  }
  c.ok(averageAfter(false) !== averageAfter(true) && d2.books.avg === averageAfter(false).toString(),
    `the average after the day is ${px(averageAfter(false))}, the buys then the sale (the sale first would give ${px(averageAfter(true))}): ${d2.books.avg}`)
  const since = await k.mark()
  const body = await jsonOf(await k.send('POST', `/ib/runs/${k.state.id}/assumed`, { through: day }))
  const fills = (await k.fills()).filter((f) => f.filledOn === day)
  const last = fills.at(-1)
  c.ok(body.orders === null && nothing(await since()) && body.days[0].fills === fills.length && last.side === 'sell' && last.orderKind === 'take-profit' && last.dayPart === 'after-close'
    && fills.slice(0, -1).every((f) => f.side === 'buy' && f.dayPart === 'close') && last.id > Math.max(...fills.slice(0, -1).map((f) => f.id)),
  'the take-profit is stored last, after the close (day_part), behind the buys at the close')
  const d3 = await k.detail()
  c.ok(same(d3.books, d2.books) && d3.books.avg === averageAfter(false).toString() && d3.pendingCount === 0, 'no figure moves: the booked fills give the same average')
}

// ---- day 4: reached in the 08:00 pre-market candle --------------------------------------------------------------------------------------------
async function reachedInPreMarket(k: CandlesKit): Promise<void> {
  const { c } = k
  const day = S(4)
  const { d0, tp } = await morningOf(k, day, 'day 4')
  c.ok((await k.collect(day, '04:33')).msgs.length === 0, 'the 04:33 run: no message')
  k.candle(day, '08:00', tp.price)
  c.ok((await k.collect(day, '08:03')).msgs.length === 0, 'the 08:03 run: the 08:00 candle is still forming')
  const told = await k.collect(day, '08:33')
  c.ok(same(told.msgs, [toldLine(tp.price, tp.shares, '08:00', 'pre')]), `the 08:33 run tells once, exactly: ${told.msgs[0]}`)
  const d1 = await k.detail()
  c.ok(same(d1.plan.early, [{ date: day, order: tp.order, seen: { by: 'candle', at: startOf(day, '08:00'), session: 'pre' }, place: 'before-close', why: 'assumed' }])
    && d1.books.shares === d0.books.shares - tp.shares, `early, before the close, seen in the pre-market: the run holds ${d1.books.shares} sh`)

  // "Edit and book": the sale as the owner books it (a take-profit fill of a normal take-profit is before the close), the day's buys as not filled
  await k.closeDay(day)
  const since = await k.mark()
  const edit = await k.send('PUT', `/ib/runs/${k.state.id}/assumed/${day}`, { fills: [{ side: 'sell', shares: tp.shares, price: formatUsd(tp.price), orderKind: 'take-profit' }] })
  const body = await jsonOf(edit)
  const fills = (await k.fills()).filter((f) => f.filledOn === day)
  c.ok(edit.status === 201 && body.ids.length === 1 && body.orders === null && nothing(await since()) && fills.length === 1 && fills[0].source === 'manual' && fills[0].orderKind === 'take-profit' && fills[0].dayPart === 'before-close',
    `PUT /assumed/${day} with the take-profit line -> 201: stored manual, before the close: ${JSON.stringify(body)}`)
  const d2 = await k.detail()
  c.ok(d2.books.shares === d0.books.shares - tp.shares && d2.pendingCount === 0 && same((await k.repos.ibSettledDayRepo.listForRun(k.state.id)).map((m) => `${m.tradeDate} ${m.how}`).slice(-1), [`${day} manual`]),
    'the day is settled by hand: only the sale counts, the buys the owner did not book are gone')
}
