/**
 * The price trigger of an Infinite Buying run and the narrowed cash correction, the last Infinite Buying step of the operator e2e: one run on a
 * ticker of its own (IBPT: 20 splits, pool 2000.00, cost 0, `reverseOnPrice` on) over three trading days after the reverse step's last, through
 * the real HTTP app and the real 04:30 job. The closes: 10.00 the day before day 1, 8.40 on day 1 and 9.00 on day 2; the pre-market price is
 * 10.00 every morning.
 *   create     the run is created with the trigger on (settings and detail say so); a cash correction of 100.00 dated far back is stored with the
 *              cycle's start (its date is not the body's) and counts in the books
 *   day 1      the first buy is sent, 100 shares are typed at 10.00; a cash correction is refused (`ib-cash-after-buy`), the detail's
 *              `cashAdjustable` is false, and so is a manual correction that answers no split (`ib-manual-not-split`)
 *   day 2      the last close 8.40 is below 10.00 x 0.85: reverse day 1 because of the price (T 9.524), one market-on-close sell, and the message
 *              says why
 *   day 3      the last close 9.00 is above that line: normal again, first half, with the normal lines; the run is closed
 * The story books nothing after day 1: each day it does not book is settled as nothing filled, so that no order of it is assumed.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { morning } from './e2e-ib-assumed-kit'
import { joined, makeIbKit, row, SPLITS, type IbKit } from './e2e-ib-kit'
import { R } from './e2e-ib-reverse-kit'
import { closeOthers } from './e2e-split-calendar-ib'

const PT = 'IBPT'
const PT_NAME = 'E2E IB price'
const POOL_CENTS = 200_000
const CASH_CORRECTION_CENTS = 10_000
const days: ISODate[] = [nextTradingDay(R(5))]
while (days.length < 3) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 3). */
const P = (n: number): ISODate => days[n - 1]!
/** The same day helper for the step that follows (its own name: the capture kit exports a `P` of its own). */
export const PRICE_DAY = P

export async function checkIbPrice(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const closes = { [prevTradingDay(P(1))]: '10.00', [P(1)]: '8.40', [P(2)]: '9.00' }
  const pre = Object.fromEntries([P(1), P(2), P(3)].map((d) => [d, '10.00']))
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: PT, name: PT_NAME, closes, highs: {}, pre, splits: {} })
  k.install()
  try {
    await create(k)
    await firstBuy(k)
    await reverseOnPrice(k)
    await normalAgain(k)
  } finally {
    k.restore()
  }
}

/** The cycle's start, the cash correction stored with it and the books that count it. */
async function create(k: IbKit): Promise<void> {
  const { c } = k
  k.clock(P(1), '04:00')
  await closeOthers(k)
  const created = await k.send('POST', '/ib/runs', { name: PT_NAME, ticker: PT, poolCents: POOL_CENTS, splits: SPLITS, compounding: false, costPpm: 0, reverseOnPrice: true })
  c.ok(created.status === 201, `POST /api/ib/runs ${PT} (20 splits, pool 2000.00, cost 0, reverseOnPrice) -> 201`)
  k.state.id = ((await jsonOf(created)) as { id: number }).id
  const detail = await k.detail()
  c.ok(detail.run.settings.reverseOnPrice === true && detail.reverse.onPrice === true, "the run's settings and the detail's reverse say the price trigger is on")

  const cash = await k.send('POST', `/ib/runs/${k.state.id}/corrections`, { kind: 'cash', amountCents: CASH_CORRECTION_CENTS, effectiveOn: '1999-01-01' })
  const rows = (await k.get(`/ib/runs/${k.state.id}/corrections`)) as { id: number; kind: string; effectiveOn: string }[]
  c.ok(cash.status === 201 && rows.length === 1 && rows[0]!.kind === 'cash' && rows[0]!.effectiveOn === P(1),
    `a cash correction of 100.00 before the first buy -> 201, stored with the cycle's start ${P(1)}, not the 1999 date of the body: ${JSON.stringify(rows)}`)
  k.ledger.corrections.push({ id: 1, kind: 'cash', effectiveOn: P(1), amountCents: CASH_CORRECTION_CENTS })
  const after = await k.detail()
  c.ok(after.cashAdjustable === true && after.books.cashCents === POOL_CENTS + CASH_CORRECTION_CENTS, `before the first buy the cash can still be corrected, and the books hold ${after.books.cashCents} cents`)
}

/** Day 1: the first buy is sent and typed; afterwards cash and manual corrections are refused. */
async function firstBuy(k: IbKit): Promise<void> {
  const { c } = k
  const day1 = await morning(k, P(1))
  c.ok(day1.counts.sent === 1 && day1.msgs.length === 1, `day 1: the first buy is sent: ${JSON.stringify(day1.counts)}`)
  k.clock(P(1), '10:00')
  await k.book('buy', 100, '10.00', P(1))
  const cash = await k.send('POST', `/ib/runs/${k.state.id}/corrections`, { kind: 'cash', amountCents: 100 })
  c.ok(cash.status === 422 && (await jsonOf(cash)).error === 'ib-cash-after-buy' && (await k.detail()).cashAdjustable === false,
    'after the first buy a cash correction -> 422 ib-cash-after-buy, and the detail says the cash cannot be adjusted')
  const manual = await k.send('POST', `/ib/runs/${k.state.id}/corrections`, { kind: 'manual', effectiveOn: P(1), shares: 1, avgPrice: '10' })
  c.ok(manual.status === 422 && (await jsonOf(manual)).error === 'ib-manual-not-split', 'a manual correction that answers no split -> 422 ib-manual-not-split')
}

/** Day 2: the last close 8.40 is below 10.00 x 0.85 = 8.50. */
async function reverseOnPrice(k: IbKit): Promise<void> {
  const { c } = k
  const day2 = await morning(k, P(2))
  k.clock(P(2), '10:00')
  const text = joined(day2.msgs)
  const plan = (await k.detail()).plan
  const qs = BigInt(Math.floor((2 * k.at(P(2)).b.shares) / SPLITS))
  c.ok(plan.kind === 'reverse' && plan.mode === 'reverse' && plan.reverseDay === 1 && plan.reverseReason === 'price' && plan.reverseOnPrice === true && plan.t === '9.524'
    && plan.orders.length === 1 && plan.orders[0].side === 'sell' && plan.orders[0].type === 'moc' && plan.orders[0].price === null,
  `day 2: reverse day 1 entered by the price (8.40 < 10.00 x 0.85), T ${plan.t}, one market-on-close sell`)
  c.ok(day2.msgs.length === 1 && text.includes(t('ib-why-price', 'en')) && text.includes(row('sell', 'moc', 'reverse-sell', qs, null)),
    `day 2, 04:30: one message that gives the price as the reason and has the market-on-close sell of ${qs} sh`)
  await k.settle(P(2))
}

/** Day 3: the last close 9.00 is above the line: normal again. */
async function normalAgain(k: IbKit): Promise<void> {
  const { c } = k
  const day3 = await morning(k, P(3))
  k.clock(P(3), '10:00')
  const text = joined(day3.msgs)
  const plan = (await k.detail()).plan
  c.ok(day3.msgs.length === 1 && plan.mode === 'normal' && plan.kind === 'first-half' && plan.reverseDay === 0 && plan.reverseReason === null
    && k.normalLines(P(3), true).every((l) => text.includes(l)) && !text.includes(t('ib-why-price', 'en')),
  `day 3: normal again (first half, 9.00 is above the line), with the normal lines: ${k.normalLines(P(3), true).join(' | ')}`)
  await k.settle(P(3))
  const closed = await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })
  c.ok(closed.status === 200 && (await k.detail()).run.status === 'closed', 'the run is closed')
}
