/**
 * The IBSC story (G11a), the last step of the operator e2e: Infinite Buying on candles that disagree with the stored prices, and on a morning the
 * outside calendar calls closed. One run on a ticker of its own (IBSC: 20 splits, pool 2000.00, cost 0, compounding off, every close 9.00) over
 * Monday 2027-10-18 to Thursday 2027-10-21 (EDT; after the closes story's 2027-10-04 to 10-07, so the clock goes forward), through the real HTTP app,
 * the real 04:30, evening and candle jobs (the collector stores every candle over the candle story's fake chart endpoint, e2e-ib-safe-candles-kit.ts)
 * and the real routes, the IB kit's fake closes and pre-market prices answering in the old terms all story.
 *   Mon  the 04:30 pass sends the first orders; after the close three buys are assumed at the stored close
 *   Tue  stored close 9.00 and stored high 9.40 are below the take-profit (10.35); a 05:00 pre-market candle reaches it: told once after the 10:33 run,
 *        and after the close the sale is an assumed fill seen by that candle
 *   Wed  (e2e-ib-safe-candles-end.ts) the chart answers every candle at 10 times (an unreported 1-for-10): the 08:03 run is held, "Start again", the
 *        next run backfills in the new terms; the guard drops Monday's, Tuesday's and Wednesday's candles, Tuesday's take-profit is withdrawn and
 *        the owner is told once that the orders sent no longer match the books
 *   Thu  (e2e-ib-safe-candles-end.ts) the outside calendar says closed: the 04:30 pass sends no orders and one message; the owner then presses
 *        "The market is open", which sends the run the day's orders
 * The messages are compared whole (e2e-ib-safe-candles-msg.ts), the guard's log lines exactly.
 */
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { dayOf, netShares, same, startOf, tpOf, tpRow } from './e2e-ib-candles-kit'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { px, SPLITS, usd } from './e2e-ib-kit'
import { checkSafeEnd } from './e2e-ib-safe-candles-end'
import { MON, SC, SC_NAME, TUE, makeSafeKit, toldLine, type SafeKit } from './e2e-ib-safe-candles-kit'
import { CLOSE, REF, TUE_TP, cycle, mondayBlock, mondayFills, mondayOrders, named, ordersOf } from './e2e-ib-safe-candles-msg'
import { ordersMessage } from './e2e-ib-fills-msg'
import type { Pool, Repos } from './e2e-price-bars-kit'

export async function checkIbSafeCandles(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, sent: readonly { text: string }[], pool: Pool): Promise<void> {
  const k = await makeSafeKit(c, dayDeps, http, sent, repos, pool)
  k.install()
  try {
    await monday(k)
    await tuesday(k)
    await checkSafeEnd(k)
  } finally {
    // the console and the clocks go back first, whatever a step did; the clean-up then runs even if the restore threw
    try {
      k.release()
      k.restore()
    } finally {
      await k.cleanup()
    }
  }
}

// ---- Monday: the first orders, and the buys assumed at the close -------------------------------------------------------------------------------
async function monday(k: SafeKit): Promise<void> {
  const { c } = k
  k.at(MON, '04:00')
  const created = await k.send('POST', '/ib/runs', { name: SC_NAME, ticker: SC, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
  c.ok(created.status === 201, `POST /api/ib/runs ${SC} (20 splits, pool 2000.00, cost 0) -> 201`)
  k.state.id = ((await jsonOf(created)) as { id: number }).id
  c.ok((await k.repos.ibRunRepo.get(k.state.id))?.assumeFrom === MON, `the run assumes fills from its start date ${MON}`)

  const job = await k.pass(MON, '04:30')
  c.ok(typeof job.counts === 'object' && job.counts.sent === 1 && same(job.msgs, [ordersMessage({ date: MON, cycle: 1, params: cycle, fills: [], last: px(CLOSE), ref: px(REF), orders: mondayOrders, run: named })]),
    `Mon 04:30: the first buy is sent, one message, whole: ${JSON.stringify(job.counts)}`)

  const first = await k.collect(MON, '04:33')
  c.ok(first.counts.stored === 1 && same(Object.keys(first.counts.outcomes), [SC]) && first.msgs.length === 0 && (first.counts.gained?.[SC] ?? []).every((d: string) => d < MON),
    `Mon 04:33: the candle job serves ${SC} alone, stores its 5-day answer and sends nothing: ${JSON.stringify(first.counts)}`)
  const back = await k.collect(MON, '08:03')
  c.ok(back.counts.backfilled === 1 && back.counts.stored === 1 && back.msgs.length === 0, 'Mon 08:03: the ticker is backfilled (60 days of 30-minute and 730 days of 1-hour candles), no message')

  const evening = await k.evening(MON)
  c.ok(same(evening, { stored: 1, behind: 0 }), `Mon 17:00: the evening job stores the close: ${JSON.stringify(evening)}`)
  const d = await k.detail()
  const a = dayOf(d, MON)
  const filled = a.rows.filter((r: any) => r.outcome === 'filled')
  c.ok(d.pendingCount === 1 && a.open === true && a.flag === null && filled.length === 3 && filled.every((r: any) => r.side === 'buy' && r.place === 'close' && r.fillPrice === CLOSE.toString())
    && netShares(a) === 11 && d.books.shares === 11 && d.books.avg === CLOSE.toString() && d.plan.early.length === 0,
  'after the close the three buys at or above it (the main row and the ladder rows at 10.00 and 9.09) are assumed filled at the stored close 9.00: 11 shares, nothing early')
}

// ---- Tuesday: the day judged by candles ----------------------------------------------------------------------------------------------------------
async function tuesday(k: SafeKit): Promise<void> {
  const { c, repos } = k
  const job = await k.pass(TUE, '04:30')
  const d0 = await k.detail()
  const tp = tpOf(d0)
  c.ok(typeof job.counts === 'object' && job.counts.sent === 1 && same(job.msgs, [ordersMessage({
    date: TUE, cycle: 1, params: cycle, fills: mondayFills, last: px(CLOSE), ref: px(REF), blocks: [mondayBlock()], orders: ordersOf(mondayFills, TUE), run: named,
  })]), 'Tue 04:30: one message, whole: Monday explained as assumed filled, the orders on the eleven assumed shares')
  c.ok(tp.price === TUE_TP.price && tp.shares === TUE_TP.shares && d0.plan.early.length === 0 && d0.sent === 'same', `the take-profit is ${px(tp.price)} for ${tp.shares} shares (15 % over 9.00, after the quarter)`)

  const first = await k.collect(TUE, '04:33')
  c.ok(same(first.counts.gained, { [SC]: [MON] }) && first.msgs.length === 0, "Tue 04:33: Monday's afternoon is filled in and nothing is sent: the orders are the same")
  k.candle(TUE, '05:00', tp.price)
  const told = await k.collect(TUE, '10:33')
  c.ok(same(told.msgs, [toldLine(tp.price, tp.shares, '05:00', 'pre')]), `Tue 10:33: the 05:00 pre-market candle reaches ${px(tp.price)}; one line, exactly: ${told.msgs[0]}`)
  const d1 = await k.detail()
  c.ok(same(d1.plan.early, [{ date: TUE, order: tp.order, seen: { by: 'candle', at: startOf(TUE, '05:00'), session: 'pre' }, place: 'before-close', why: 'assumed' }])
    && d1.books.shares === d0.books.shares - tp.shares && (await k.notified(TUE, 'take-profit')), 'the run counts the sale at once, seen at 05:00 pre-market, and the line is on record')

  const evening = await k.evening(TUE)
  const stored = (await repos.priceHistoryRepo.listForTicker(SC)).find((r) => r.tradeDate === TUE)
  c.ok(same(evening, { stored: 1, behind: 0 }) && stored?.close === CLOSE && stored.high === usd('9.40'), `Tue 17:00: the evening job stores the close 9.00 and the high 9.40, both under ${px(tp.price)}`)
  const d2 = await k.detail()
  const a = dayOf(d2, TUE)
  c.ok(d2.plan.early.length === 0 && a.open === true && a.flag === null && tpRow(a).outcome === 'filled' && tpRow(a).place === 'before-close' && tpRow(a).fillPrice === tp.order.price
    && same(tpRow(a).seen, { by: 'candle', at: startOf(TUE, '05:00'), session: 'pre' }) && d2.books.shares === d0.books.shares + netShares(a),
  'after the close the Cycles tab shows the sale assumed before the close, seen by the 05:00 pre-market candle, and the books count it once')
}
