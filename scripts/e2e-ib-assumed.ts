/**
 * Assumed fills, the operator e2e: one Infinite Buying run on a ticker of its own (IBAQ: 20 splits, pool 2000.00, cost 0.1 %, compounding off)
 * through the real HTTP app, the real 04:30 and evening jobs and the real Telegram action handler, on the scratch database, over the trading
 * days from Monday 2027-01-04. The fake provider answers a close and a high a day (e2e-ib-assumed-kit.ts says what each day does to the orders).
 *   1. day 1: the first buy is sent, the evening job stores the close and the high, and the run page counts the buy as filled
 *   2. day 2: the morning message explains day 1 line by line and carries "Filled as assumed"; its orders are the run page's
 *   3. the button books the assumed fill without moving a figure
 * The days after that live in e2e-ib-assumed-days.ts (an edited day, a day that fills nothing, typed fills, a refused write) and
 * e2e-ib-assumed-end.ts (the dashboard, an assumed sell-out and cycle 2, a flagged day); e2e-ib-assumed-kit.ts has the days, the prices
 * and the expected lines. The step owns the clock, as the IBTQ step does (e2e-ib-kit.ts).
 */
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { t } from '../packages/telegram/src/i18n'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { checkAssumedDays } from './e2e-ib-assumed-days'
import { checkAssumedEnd } from './e2e-ib-assumed-end'
import { checkCorrectedClose } from './e2e-ib-assumed-closes'
import {
  A, AQ, AQ_COST_PPM, AQ_NAME, AQ_POOL_CENTS, AQ_SPLITS, booksOf, evening, feeOf, fill, filledLine, hasBlock, makeAssumedKit, morning, notFilledLine, orderLine, orderLinesIn,
  pressButton, px, usd, type Ledger, type OrderWire,
} from './e2e-ib-assumed-kit'
import type { IbKit } from './e2e-ib-kit'

export async function checkIbAssumed(c: E2eCtx, dayDeps: DayDeps, httpDeps: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const k = makeAssumedKit(c, dayDeps, httpDeps, sent)
  k.install()
  try {
    const ledger = await firstDay(k)
    await settleWithButton(k)
    await checkAssumedDays(k, ledger)
    await checkAssumedEnd(k, ledger)
    await checkCorrectedClose(k, ledger)
  } finally {
    k.restore()
  }
}

async function firstDay(k: IbKit): Promise<Ledger> {
  const { c } = k
  const ledger: Ledger = []

  // ---- 1. day 1: the first buy is sent at 04:30; the evening job stores the close and the high -------------------------------------------
  k.clock(A(1), '04:00')
  const created = await k.send('POST', '/ib/runs', { name: AQ_NAME, ticker: AQ, poolCents: AQ_POOL_CENTS, splits: AQ_SPLITS, compounding: false, costPpm: AQ_COST_PPM })
  c.ok(created.status === 201, 'POST /api/ib/runs IBAQ (20 splits, pool 2000.00, compounding off, cost 0.1 %) -> 201')
  const id = ((await jsonOf(created)) as { id: number }).id
  k.state.id = id
  c.ok((await k.repos.ibRunRepo.get(id))?.assumeFrom === A(1), `a new run starts assuming from its start date ${A(1)}`)

  const day1 = await morning(k, A(1))
  const sent1: OrderWire[] = (await k.log()).find((e) => e.tradeDate === A(1) && e.kind === 'morning').orders
  const main1 = sent1[0]!
  c.ok(day1.counts.sent === 1 && day1.msgs.length === 1 && main1.kind === 'main' && main1.price === usd('44.00').toString() && main1.shares === 2 && sent1.length > 1,
    `day 1: the job sent the first buy, 2 sh at round_cent(40.00 x 1.10) = $44.00, and ${sent1.length - 1} ladder rows: ${JSON.stringify(day1.counts)}`)
  await evening(k, A(1))

  const stored = (await k.repos.priceHistoryRepo.listForTicker(AQ)).find((r) => r.tradeDate === A(1))
  c.ok(stored?.close === usd('40.00') && stored.high === usd('40.60'), `price_history holds day 1 with its close ${px(usd('40.00'))} and its high ${px(usd('40.60'))}: ${JSON.stringify(stored, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))}`)
  ledger.push(fill('buy', 2, '40.00', A(1)))
  const books1 = booksOf(ledger)
  const evening1 = await k.detail()
  const [d1] = evening1.plan.assumedDays
  // The close 40.00 is under the main row (44.00) and above every ladder row (33.30 and lower): the main row is the one fill.
  c.ok(evening1.plan.assumedDays.length === 1 && d1.date === A(1) && d1.flag === null && d1.open === true && d1.close === usd('40.00').toString() && d1.high === usd('40.60').toString(),
    `the run page lists day 1 as assumed (close ${px(usd('40.00'))}, high ${px(usd('40.60'))}) for the plan of ${evening1.plan.date}`)
  c.ok(d1.rows[0].kind === 'main' && d1.rows[0].outcome === 'filled' && d1.rows[0].fillPrice === usd('40.00').toString() && d1.rows[0].feeCents === feeOf(usd('40.00'), 2)
    && d1.rows.slice(1).every((r: any) => r.outcome === 'not-filled'), `the first buy is filled at the close with a fee of ${feeOf(usd('40.00'), 2)}c, every ladder row is not filled`)
  c.ok(evening1.pendingCount === 1 && (await k.get(`/ib/runs/${id}/fills`)).length === 0, 'pendingCount is 1 and no fill is booked')
  c.ok(evening1.books.shares === books1.shares && evening1.books.avg === books1.avg.toString() && evening1.books.cashCents === books1.cashCents && evening1.books.runFeesCents === feeOf(usd('40.00'), 2),
    `the books count the assumed buy: ${books1.shares} sh at ${px(books1.avg)}, cash ${books1.cashCents}c`)
  c.ok(evening1.plan.date === A(2) && evening1.plan.shares === books1.shares && evening1.plan.avg === books1.avg.toString() && evening1.plan.t === books1.t && evening1.plan.kind === 'first-half',
    `and the plan of ${A(2)} is computed on it: first half, T ${books1.t}`)

  // ---- 2. day 2, 04:30: the message explains day 1 line by line, and carries the button ---------------------------------------------------
  const day2 = await morning(k, A(2))
  const text = day2.msgs[0]!
  k.clock(A(2), '04:35')
  const before = await k.detail()
  const block = [
    t('ib-assumed-day', 'en', { date: A(1), close: px(usd('40.00')) }), filledLine(main1, usd('40.00')), notFilledLine(sent1.length - 1), t('ib-assumed-days-how', 'en'),
  ]
  c.ok(day2.counts.sent === 1 && day2.msgs.length === 1 && hasBlock(text, block), `day 2 message: the block of day 1, line by line:\n    ${block.join('\n    ')}`)
  c.ok(text.indexOf(block[3]!) < text.indexOf(t('ib-mode', 'en', { mode: t('ib-day-first-half', 'en') })) && text.indexOf(t('ib-orders-head', 'en', { name: AQ_NAME, ticker: AQ, date: A(2), cycle: 1 })) === 0,
    'the block comes after the head line and before the mode line')
  c.ok(before.plan.orders.length > 2 && before.plan.orders.every((o: OrderWire) => text.includes(orderLine(o))) && orderLinesIn(text).length === before.plan.orders.length
    && before.plan.provisional === false, `the orders of the message are the detail's: ${before.plan.orders.length} rows, and the message has no other order line`)
  const logged = (await k.log()).find((e) => e.tradeDate === A(2) && e.kind === 'morning')
  c.ok(JSON.stringify(logged.orders) === JSON.stringify(before.plan.orders) && logged.state.assumedDays.length === 1 && logged.state.assumedDays[0].date === A(1)
    && logged.state.assumedDays[0].rows[0].outcome === 'filled', 'the log row keeps the orders and the assumed day it was computed on')
  const button = k.extras.at(-1)!
  const data = `ib:f:${id}:${A(1)}`
  c.ok(button.text === text && JSON.stringify((button.extra as any).reply_markup.inline_keyboard) === JSON.stringify([[{ text: t('ib-btn-filled-assumed', 'en'), callback_data: data }]]),
    `the message carries one button, "${t('ib-btn-filled-assumed', 'en')}" (${data})`)
  return ledger
}

/** 3. "Filled as assumed": the assumed fill is booked as it was assumed, and no figure moves. */
async function settleWithButton(k: IbKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  const before = await k.detail()
  const logBefore = (await k.log()).length
  const textsBefore = k.texts().length
  const bot = pressButton(k)
  await bot.press('chat-1', `ib:f:${id}:${A(1)}`)
  const item = t('ib-settled-item-one', 'en', { date: A(1) })
  c.ok(bot.sends.length === 1 && bot.sends[0]!.chat === 'chat-1' && bot.sends[0]!.text === t('ib-settled', 'en', { name: AQ_NAME, ticker: AQ, list: item }),
    `the reply names the day and its fill count: ${bot.sends[0]?.text}`)
  const fills = (await k.get(`/ib/runs/${id}/fills`)) as any[]
  const main1 = (await k.log()).find((e) => e.tradeDate === A(1)).orders[0]
  c.ok(fills.length === 1 && fills[0].source === 'assumed' && fills[0].orderKind === 'main' && String(fills[0].orderPrice) === main1.price && fills[0].side === 'buy' && fills[0].shares === 2
    && String(fills[0].price) === usd('40.00').toString() && fills[0].fee === feeOf(usd('40.00'), 2) && fills[0].filledOn === A(1),
  `the fill is stored with source assumed, the order's kind (${fills[0]?.orderKind}) and the order's price (${px(BigInt(fills[0]?.orderPrice))}), at the assumed price and fee`)
  const marks = await k.repos.ibSettledDayRepo.listForRun(id)
  c.ok(marks.length === 1 && marks[0]!.tradeDate === A(1) && marks[0]!.how === 'assumed', 'ib_settled_days has day 1, how assumed')
  const after = await k.detail()
  c.ok(JSON.stringify(after.books) === JSON.stringify(before.books) && JSON.stringify(after.plan.orders) === JSON.stringify(before.plan.orders) && after.plan.t === before.plan.t
    && after.plan.assumedDays.length === 0 && after.pendingCount === 0, 'the detail\'s books and orders are the same before and after the press; nothing is assumed any more')
  c.ok(k.texts().length === textsBefore && (await k.log()).length === logBefore, 'no fresh orders are sent and no log row is written: nothing changed')

  await bot.press('chat-1', `ib:f:${id}:${A(1)}`)
  c.ok(bot.sends.length === 2 && bot.sends[1]!.text === t('ib-settled-nothing', 'en', { name: AQ_NAME, ticker: AQ, date: A(1) }), `a second press answers that nothing is left: ${bot.sends[1]?.text}`)
  c.ok(((await k.get(`/ib/runs/${id}/fills`)) as any[]).length === 1 && (await k.repos.ibSettledDayRepo.listForRun(id)).length === 1, 'and stores nothing')
}
