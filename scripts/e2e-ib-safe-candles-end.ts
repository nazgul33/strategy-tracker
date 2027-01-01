/**
 * The IBSC story, Wednesday and Thursday (e2e-ib-safe-candles.ts has Monday and Tuesday).
 *   Wed 04:30 the orders count Tuesday's sale (seen at 05:00); 04:33 fills in Tuesday's afternoon and sends nothing
 *       08:03 the chart answers every candle at 10 times (a 1-for-10 nobody reports): the run is held, no candle is stored, the owner is told once
 *       08:10 "Start again" (`POST /api/price-bars/IBSC/restart`): the candles are deleted
 *       08:33 the run backfills in the new terms: Monday, Tuesday and Wednesday are stored at 10 times, and the guard drops them all (Monday by its
 *             close, Tuesday by its high, Wednesday, which has no stored close, by the close before); Tuesday's take-profit is `uncertain` and
 *             withdrawn (one line), the sale is back in the shares, Wednesday is not early, and the owner is told once that the sent orders no longer
 *             match the books (they stand as sent)
 *   Thu 04:30 the outside calendar says the market is closed: `market-closed`, no log row, no close requested, one message with the button "The
 *             market is open"; 05:00 nothing
 *       05:10 the owner presses it: the run's orders of the day are fixed and sent once, on the books with Tuesday's sale taken back; a second
 *             press sends nothing
 *       06:00 the closed answer still holds the pass: the pressed run has nothing left and a second run, created meanwhile, gets nothing
 * The press needs Wednesday's close (9.00, as every day's), which the guard then reads too: one more line, for Wednesday by its own close.
 */
import { t } from '../packages/telegram/src/i18n'
import { partsOf } from './e2e-ib-assumed-kit'
import { jsonOf } from './e2e-ctx'
import { dayOf, same, tpRow } from './e2e-ib-candles-kit'
import { booksChanged, linesText, partsText } from './e2e-ib-day-kit'
import { SC, SC_NAME, THU, TUE, WED, withdrawnDayLine, type SafeKit } from './e2e-ib-safe-candles-kit'
import { mondayBlock, mondayFills, named, ordersOf, REF, CLOSE, TUE_TP, cycle, tuesdayBlock, tuesdayBuys, tuesdaySale, wednesdayBlock, wednesdayBuys } from './e2e-ib-safe-candles-msg'
import { ordersMessage } from './e2e-ib-fills-msg'
import { px, SPLITS } from './e2e-ib-kit'

export async function checkSafeEnd(k: SafeKit): Promise<void> {
  await wednesday(k)
  await thursday(k)
}

/** The three lines the guard writes for the story, as the format of `logCandleDrop` words them (amounts in four decimals). */
const DROPS = [
  `[ib-candles] dropped ${SC} 2027-10-18 (close): stored close 9.0000, last regular candle 90.0000; judged without candles`,
  `[ib-candles] dropped ${SC} 2027-10-19 (high): stored high 9.4000, regular candles' high 91.0000; judged without candles`,
  `[ib-candles] dropped ${SC} 2027-10-20 (before): previous close of 2027-10-19 9.0000, a candle's close 90.0000; judged without candles`,
]
/** The line the press adds: Wednesday's close is stored by then, and the candle is 10 times it. */
const WED_CLOSE_DROP = `[ib-candles] dropped ${SC} 2027-10-20 (terms): stored close 9.0000, a candle's close 90.0000; judged without candles`
const dropsOf = (k: SafeKit): string[] => k.drops.filter((l) => l.includes(` ${SC} `)).sort()

async function wednesday(k: SafeKit): Promise<void> {
  const { c, provider } = k
  const job = await k.pass(WED, '04:30')
  const d0 = await k.detail()
  const withSale = [...mondayFills, ...tuesdayBuys, tuesdaySale]
  c.ok(typeof job.counts === 'object' && job.counts.sent === 1 && same(job.msgs, [ordersMessage({
    date: WED, cycle: 1, params: cycle, fills: withSale, last: px(CLOSE), ref: px(REF), blocks: [mondayBlock(), tuesdayBlock(true)], orders: ordersOf(withSale, WED), run: named,
  })]), "Wed 04:30: one message, whole: Tuesday's take-profit is explained as reached in the half hour from 05:00 (pre-market), the orders are on the shares that are left")
  c.ok(d0.books.shares === 13 && tpRow(dayOf(d0, TUE)).outcome === 'filled' && d0.plan.early.length === 0 && d0.sent === 'same', 'the run holds 13 shares: 11 + 11 bought on Tuesday - 9 sold; nothing is early')

  const first = await k.collect(WED, '04:33')
  c.ok(same(first.counts.gained, { [SC]: [TUE] }) && first.msgs.length === 0, "Wed 04:33: Tuesday's afternoon and evening candles are filled in and nothing is sent: the orders are the same")
  const oldTop = await k.maxClose()

  // the provider's candles of every day up to Wednesday come back at 10 times, with no split reported
  provider.scale.set(SC, { before: THU, factor: 10 })
  const held = await k.collect(WED, '08:03')
  c.ok(held.counts.held === 1 && held.counts.stored === 0 && held.counts.outcomes[SC] === 'terms-changed' && same(held.msgs, [t('bars-terms-changed', 'en', { tickers: SC })]) && (await k.maxClose()) === oldTop,
    `Wed 08:03: the run is held, nothing is stored (the highest stored close stays ${oldTop}) and the owner is told once: ${JSON.stringify(held.counts)}`)
  const stillCounted = await k.detail()
  c.ok(same(stillCounted.books, d0.books) && stillCounted.plan.early.length === 0, 'the held run changed no figure of the run page')

  k.at(WED, '08:10')
  const restart = await k.send('POST', `/price-bars/${SC}/restart`)
  c.ok(restart.status === 200 && same(await jsonOf(restart), { ok: true }) && (await k.maxClose()) === 0, 'POST /api/price-bars/IBSC/restart -> 200 { ok: true }: no candle of IBSC is left')

  const parts = await partsText(k, WED)
  const back = await k.collect(WED, '08:33')
  const line = withdrawnDayLine(TUE_TP.price, TUE)
  const onNewBooks = ordersOf([...mondayFills, ...tuesdayBuys], WED)
  c.ok(back.counts.backfilled === 1 && back.counts.stored === 1 && back.counts.held === 0 && (back.counts.gained?.[SC] ?? []).includes(TUE) && (await k.maxClose()) === oldTop * 10,
    `Wed 08:33: the run backfills the ticker in the new terms (the highest stored close is ${oldTop * 10}, ten times)`)
  const notice = booksChanged(k, WED)
  c.ok(same(back.msgs, [line, notice]) && (await partsText(k, WED)) === parts, `the candle step sends exactly two messages, in this order: ${line}, and the plain notice "${notice}"; the stored parts are as sent`)
  c.ok(!(await k.notified(TUE, 'take-profit')) && !(await k.notified(WED, 'settle-waiting')), "Tuesday's take-profit mark is removed, and the waiting message was not needed")

  // the run page, read twice
  const d1 = await k.detail()
  const d2 = await k.detail()
  const tue = dayOf(d1, TUE)
  c.ok(tpRow(tue).outcome === 'uncertain' && tpRow(tue).seen === null && tpRow(tue).place === null && tpRow(tue).fillPrice === null && tue.open === true && tue.flag === null,
    "the run page: Tuesday's take-profit is uncertain (no candle is used and the stored high 9.40 is under it), counted as not filled")
  c.ok(d1.books.shares === d0.books.shares + TUE_TP.shares && d1.plan.early.length === 0 && d1.sent === 'differs' && linesText(d1.plan.orders) === linesText(onNewBooks) && same(d1.plan, d2.plan) && same(d1.books, d2.books),
    `the sale no longer counts: ${d0.books.shares} sh -> ${d1.books.shares} sh; Wednesday is not early although a 10x candle exceeds ${px(TUE_TP.price)}; the run page plans on the new books and says the sent orders differ; a second read is the same`)
  const rows = (await k.log()).filter((e) => e.tradeDate === WED && (e.kind === 'morning' || e.kind === 'resend' || e.kind === 'changed')).map((e) => e.kind).sort()
  c.ok(same(rows, ['changed', 'morning']), "Wednesday's log has the morning row and one row of the notice")
  c.ok(same(dropsOf(k), [...DROPS].sort()) && k.drops.length === 3, `the guard logged one line for each of the three days, Monday's by its close, Tuesday's by its high and Wednesday's by the close before: ${JSON.stringify(k.drops)}`)
}

async function thursday(k: SafeKit): Promise<void> {
  const { c, repos } = k
  const id = k.state.id
  const rowsBefore = (await k.log()).length
  const asked = k.closeRequests.length
  const crossed = k.cross.asked.length
  const buttonsBefore = k.extras.length
  k.cross.closed = true
  const job = await k.pass(THU, '04:30')
  const text = `${t('ib-market-closed', 'en', { date: THU })} ${t('ib-market-closed-press', 'en')}`
  c.ok(job.counts === 'market-closed' && same(job.msgs, [text]) && (await k.log()).length === rowsBefore && (await partsOf(k, THU)).length === 0 && k.closeRequests.length === asked && same(k.cross.asked.slice(crossed), [THU]),
    `Thu 04:30: the outside calendar says closed: the pass answers market-closed, sends exactly one message (${text.slice(0, 60)}...), fixes no part, writes no log row and asks for no close`)
  const buttons = k.extras.slice(buttonsBefore)
  c.ok(same(buttons, [{ text, extra: { reply_markup: { inline_keyboard: [[{ text: t('ib-btn-market-open', 'en', { name: SC_NAME }), callback_data: `ib:mo:${id}:${THU}` }]] } } }]),
    `the message has one button, "The market is open" for the waiting run: ${JSON.stringify(buttons.map((b) => b.extra))}`)
  const rows = (await repos.notificationRepo.listBefore(null, 200)).filter((n) => n.text === text)
  c.ok(rows.length === 1 && rows[0]!.chatId === 'chat-1' && rows[0]!.runId === null && text.includes(THU), 'one notifications row for the line, for chat-1, with no run, naming 2027-10-21')

  const later = await k.pass(THU, '05:00')
  c.ok(later.counts === 'market-closed' && later.msgs.length === 0 && (await k.log()).length === rowsBefore && k.closeRequests.length === asked && same(k.cross.asked.slice(crossed), [THU]),
    'Thu 05:00: the pass is held again, and sends nothing, writes nothing, asks for no close and makes no second cross-check request')
  await marketIsOpen(k)
  c.ok(same(dropsOf(k), [...DROPS, WED_CLOSE_DROP].sort()) && k.drops.length === 4 && (await repos.notificationRepo.listBefore(null, 200)).filter((n) => n.text === text).length === 1,
    `the story ends with four guard lines, the three of Wednesday morning and one for Wednesday's stored close, and the one closed-market message: ${JSON.stringify(k.drops.slice(3))}`)
}

/** "The market is open" is pressed on the closed Thursday: the pressed run gets its day once, and a run not pressed gets nothing. */
async function marketIsOpen(k: SafeKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  const fills = [...mondayFills, ...tuesdayBuys, ...wednesdayBuys()]
  const message = ordersMessage({ date: THU, cycle: 1, params: cycle, fills, last: px(CLOSE), ref: px(REF), blocks: [mondayBlock(), tuesdayBlock(false), wednesdayBlock()], orders: ordersOf(fills, THU), run: named })
  const unwire = k.wireOpenMarket(THU)
  try {
    k.at(THU, '05:10')
    const pressed = await k.mark()
    const press = await k.send('POST', `/ib/runs/${id}/market-open`)
    const answer = await jsonOf(press)
    const after = await pressed()
    const parts = (await partsOf(k, THU)).map((p) => p.part).sort()
    c.ok(press.status === 200 && same(answer, { outcome: 'sent' }) && same(after.msgs, [message]) && same(after.web, []) && after.rows === 1 && same(parts, ['close', 'limit']),
      `Thu 05:10: the press -> 200 { outcome: 'sent' }: the day is fixed in two parts and one orders message goes out, whole, with the three assumed days and the orders on the new books: ${JSON.stringify(answer)} ${after.msgs}`)
    const fixed = await partsText(k, THU)
    const again = await k.mark()
    const second = await k.send('POST', `/ib/runs/${id}/market-open`)
    const repeat = await jsonOf(second)
    c.ok(second.status === 200 && same(repeat, { outcome: 'sent' }) && same(await again(), { web: [], msgs: [], rows: 0 }) && (await partsText(k, THU)) === fixed, 'a second press -> 200 sent, and nothing is sent or written')

    k.at(THU, '05:20')
    const created = await k.send('POST', '/ib/runs', { name: `${SC_NAME} 2`, ticker: SC, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
    const other = ((await jsonOf(created)) as { id: number }).id
    const held = await k.mark()
    const pass = await k.pass(THU, '06:00')
    c.ok(created.status === 201 && same(pass.counts, { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }) && same(pass.msgs, []) && same(await held(), { web: [], msgs: [], rows: 0 })
      && (await k.repos.ibDayPlanRepo.forDates(other, [THU])).length === 0 && (await k.repos.ibDayLogRepo.listForDate(other, THU)).length === 0 && (await partsText(k, THU)) === fixed,
    `Thu 06:00: the closed answer serves the pressed run, which has nothing left; the second run, not pressed, gets no part, row or message: ${JSON.stringify(pass.counts)}`)
    c.ok((await k.send('PATCH', `/ib/runs/${other}`, { status: 'closed' })).status === 200, 'the second run is closed')
  } finally {
    unwire()
  }
}
