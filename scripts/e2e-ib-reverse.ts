/**
 * The reverse threshold of an Infinite Buying run, the last Infinite Buying step of the operator e2e: one run on a ticker of its own (IBRV: 20 splits,
 * pool 2000.00, cost 0, every close and pre-market price 10.00, 175 shares typed on day 1 at 10.00, so T is 17.500 from day 2 on) over five trading
 * days after the candles step's last, through the real HTTP app and the real 04:30 job. The run has no threshold of its own (N - 1 = 19.0 holds).
 *   day 2  the plan is second half; the check route says a threshold of 17.5 changes nothing and one of 17.4 enters reverse mode from day 3; the
 *          save "now", made after the orders went out, is dated day 3: today's orders stand and nothing is sent
 *   day 3  reverse day 1, the morning message naming 17.4; the rows of days 2 and 3 check out
 *   day 4  reverse day 2; asked on day 3's evening, once the evening job stored that close and with day 4's orders not yet fixed, the check says that
 *          leaving the threshold empty leaves reverse mode; asked after the orders went out it judges day 5 on the books as they stand and does not
 *          see that exit (it needs day 4's close); the save "from the next trading day" sends nothing and writes a change dated day 5
 *   day 5  before the 04:30 job a change dated day 6 is written, then deleted by a save "now" with no flip, which replaces the day-5 row; normal
 *          mode again; the rows of days 2 to 5 check out; a threshold that does not fit the splits is refused; the run is closed
 * The three parts of `e2e-ib-reverse-more.ts` are called inside day 5: the take-back of the pending day-6 change (right after it is written), the
 * locked cycle (after day 5 is settled: a sale of every share dated day 4 asks for the end of cycle 1 and, accepted, ends it with one notice that
 * the orders no longer match, a change is written in cycle 2, the sale cannot be deleted or edited any more, and the change is taken back in
 * cycle 2) and, after the close, the refusal of a take-back on a closed run. The story books nothing after day 1 but that sale: each day it does
 * not book is settled as nothing filled, so that no order of it is assumed.
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { formatUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { morning } from './e2e-ib-assumed-kit'
import { partsText } from './e2e-ib-day-kit'
import { joined, makeIbKit, px, row, SPLITS, type IbKit } from './e2e-ib-kit'
import { takeBackOnDay5, lockedCycle, closedRefusal } from './e2e-ib-reverse-more'
import { changes, check, mark, R, RV, RV_NAME, save, saveBody } from './e2e-ib-reverse-kit'
import { closeOthers } from './e2e-split-calendar-ib'

const POOL_CENTS = 200_000
/** 2000.00 less 175 sh at 10.00. */
const CASH_CENTS = 25_000
const usd = (cents: number): string => '$' + formatUsd(BigInt(cents) * 100n)

export async function checkIbReverse(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const closes = Object.fromEntries([prevTradingDay(R(1)), R(1), R(2), R(3), R(4), R(5)].map((d) => [d, '10.00']))
  const pre = Object.fromEntries([R(1), R(2), R(3), R(4), R(5)].map((d) => [d, '10.00']))
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: RV, name: RV_NAME, closes, highs: {}, pre, splits: {} })
  k.install()
  try {
    await firstDays(k)
    await saveNowAfterOrders(k)
    await reverseFirstDay(k)
    await reverseSecondDay(k)
    await normalAgain(k)
  } finally {
    k.restore()
  }
}

// ---- the helpers ---------------------------------------------------------------------------------------------------------------------------
const rowsOf = async (k: IbKit, day: ISODate): Promise<string[]> => (await k.log()).filter((e) => e.tradeDate === day).map((e) => e.kind)
/** The log rows of days `from` through `to` that were sent (morning or resend) must all check out as they were logged. */
async function checkRows(k: IbKit, from: ISODate, to: ISODate, label: string): Promise<number> {
  const rows = (await k.log()).filter((e) => e.tradeDate >= from && e.tradeDate <= to && (e.kind === 'morning' || e.kind === 'resend'))
  for (const r of rows) {
    const res = await k.get(`/ib/runs/${k.state.id}/log/${r.id}/check`)
    k.c.ok(res.same === true && res.fields.length === 0, `${label}: the ${r.kind} row of ${r.tradeDate} checks out: same`)
  }
  return rows.length
}

/** An orders message of the story, whole: head, the mode line and what follows, built from the catalog. */
function wholeMessage(date: ISODate, modeLine: string, star: bigint, cashCents: number, orders: string[]): string {
  return joined([
    t('ib-orders-head', 'en', { name: RV_NAME, ticker: RV, date, cycle: 1 }), modeLine, t('ib-t-line', 'en', { t: '17.500', splits: SPLITS }),
    t('ib-star-reverse', 'en', { price: px(star) }), t('ib-last-close', 'en', { price: '$10.00' }), t('ib-ref-premarket', 'en', { price: '$10.00' }),
    t('ib-books', 'en', { cash: usd(cashCents), shares: 175, avg: '$10.00' }), ...orders,
    t('ib-warn-short-closes', 'en'), // fewer than five closes are stored on these days
  ])
}

// ---- day 1: the run with no threshold, 175 shares typed ---------------------------------------------------------------------------------------
async function firstDays(k: IbKit): Promise<void> {
  const { c } = k
  k.clock(R(1), '04:00')
  await closeOthers(k)
  const created = await k.send('POST', '/ib/runs', { name: RV_NAME, ticker: RV, poolCents: POOL_CENTS, splits: SPLITS, compounding: false, costPpm: 0 })
  c.ok(created.status === 201, `POST /api/ib/runs ${RV} (20 splits, pool 2000.00, cost 0, no threshold) -> 201`)
  k.state.id = ((await jsonOf(created)) as { id: number }).id
  const detail = await k.detail()
  c.ok(detail.run.settings.reverseAboveTenths === undefined && (await changes(k)).length === 0, 'the run has no reverseAboveTenths in its settings and no change row')
  const day1 = await morning(k, R(1))
  c.ok(day1.counts.sent === 1 && day1.msgs.length === 1, `day 1: the first buy is sent: ${JSON.stringify(day1.counts)}`)
  k.clock(R(1), '10:00')
  await k.book('buy', 175, '10.00', R(1))
}

// ---- day 2: the check, then the save "now", after the day's orders went out ----------------------------------------------------------------
async function saveNowAfterOrders(k: IbKit): Promise<void> {
  const { c } = k
  const day2 = await morning(k, R(2))
  const text2 = joined(day2.msgs)
  c.ok(day2.msgs.length === 1 && text2.includes(t('ib-mode', 'en', { mode: t('ib-day-second-half', 'en') })) && k.normalLines(R(2), false).every((l) => text2.includes(l)),
    'day 2, 04:30: one message, second half with the normal lines')
  k.clock(R(2), '10:00')
  const before = (await k.detail())
  c.ok(before.plan.kind === 'second-half' && before.plan.t === '17.500' && before.plan.reverseAboveTenths === 190 && before.sent === 'same',
    'the plan is second half, T 17.500, the threshold N - 1 = 19.0 (190 tenths), and its orders were sent')
  await checkRows(k, R(2), R(2), 'before the change')

  const same = await check(k, 175)
  c.ok(same.flip === null && same.deferrable === false && same.date === R(3) && same.closeFixed === true && same.t === '17.500' && same.aboveTenths === 175,
    `POST /settings/check with 175 -> flip null, judged for day 3 as today's close orders are fixed: ${JSON.stringify(same)}`)
  const enters = await check(k, 174)
  c.ok(enters.flip === 'enters' && enters.deferrable === false && enters.closeFixed === true && enters.t === '17.500' && enters.date === R(3) && enters.reverseDay === 1 && enters.aboveTenths === 174,
    `POST /settings/check with 174 -> { flip: 'enters', t: '17.500' } from day 3, with no choice of day: ${JSON.stringify(enters)}`)
  c.ok((await changes(k)).length === 0 && (await k.detail()).plan.kind === 'second-half', 'the checks wrote nothing: no change row, the plan is still second half')

  const parts = await partsText(k, R(2))
  const sentBefore = await mark(k)
  const saved = await save(k, 174, 'now')
  const body = await jsonOf(saved)
  c.ok(saved.status === 200 && body.orders === null, `the save of 174 with reverseFrom 'now' -> 200 { orders: null }: ${JSON.stringify(body)}`)
  const since = await sentBefore()
  c.ok(since.msgs.length === 0 && since.rows === 0 && (await partsText(k, R(2))) === parts, `no message, no log row and the stored parts are unchanged: ${JSON.stringify(since.msgs)}`)
  const after = await k.detail()
  c.ok(after.plan.kind === 'second-half' && after.plan.reverseAboveTenths === 190 && after.sent === 'same' && after.reverse.aboveTenths === 190
    && after.reverse.pending?.from === R(3) && after.reverse.pending.aboveTenths === 174,
  `today stays second half with 19.0, its orders stand as sent, and 17.4 is pending from day 3: ${JSON.stringify(after.reverse)}`)
  c.ok(after.run.settings.reverseAboveTenths === 174 && JSON.stringify(await changes(k)) === JSON.stringify([[R(3), 174]]), "the run's settings read 174 and ib_reverse_changes has (cycle 1, day 3, 174)")
  c.ok(await checkRows(k, R(2), R(2), 'after the change') === 1, 'the morning row of day 2 checks out')
  await k.settle(R(2))
}

// ---- day 3: reverse day 1, on the threshold saved the day before ---------------------------------------------------------------------------------
async function reverseFirstDay(k: IbKit): Promise<void> {
  const { c } = k
  const day3 = await morning(k, R(3))
  k.clock(R(3), '10:00')
  const qs = BigInt(Math.floor((2 * 175) / SPLITS))
  const modeLine = t('ib-mode-reverse', 'en', { day: 1, since: R(3), why: t('ib-why-t-above', 'en', { above: '17.4' }) })
  c.ok(day3.msgs.length === 1 && day3.msgs[0] === wholeMessage(R(3), modeLine, 100_000n, CASH_CENTS, [row('sell', 'moc', 'reverse-sell', qs, null)]),
    `one message, whole: it names "because T went above 17.4" and has the market-on-close sell of ${qs} sh: ${day3.msgs[0]}`)
  const detail = await k.detail()
  c.ok(detail.plan.kind === 'reverse' && detail.plan.reverseDay === 1 && detail.plan.reverseEnteredOn === R(3) && detail.plan.reverseAboveTenths === 174 && detail.sent === 'same',
    "the plan is reverse day 1, entered on day 3 with the threshold 174, and the orders sent are the plan's: sent 'same'")
  c.ok(await checkRows(k, R(2), R(3), 'on day 3') === 2, 'the morning rows of days 2 and 3 both check out')
  await k.settle(R(3))
}

// ---- day 4: reverse day 2; the save from the next trading day ---------------------------------------------------------------------------------
async function reverseSecondDay(k: IbKit): Promise<void> {
  const { c } = k
  await k.evening(R(3)) // day 3's close is stored: an exit from reverse mode is judged on it
  k.clock(R(3), '17:10')
  const leaves = await check(k, null)
  c.ok(leaves.flip === 'leaves' && leaves.date === R(4) && leaves.closeFixed === false && leaves.deferrable === true && leaves.aboveTenths === 190,
    `POST /settings/check with an empty threshold, on day 3's evening -> flip 'leaves' from day 4: ${JSON.stringify(leaves)}`)
  const day4 = await morning(k, R(4))
  k.clock(R(4), '10:00')
  const detail = await k.detail()
  const qs = BigInt(Math.floor((2 * 175) / SPLITS))
  const nb = (BigInt(CASH_CENTS) * 25n) / 99_900n
  const modeLine = t('ib-mode-reverse', 'en', { day: 2, since: R(3), why: t('ib-why-t-above', 'en', { above: '17.4' }) })
  const top = wholeMessage(R(4), modeLine, 100_000n, CASH_CENTS, []).split('\n').slice(0, -1).join('\n')
  c.ok(day4.msgs.length === 1 && day4.msgs[0]!.startsWith(top + '\n') && day4.msgs[0]!.endsWith('\n' + t('ib-warn-short-closes', 'en'))
    && [row('sell', 'loc', 'reverse-sell', qs, 100_000n), row('buy', 'loc', 'reverse-buy', nb, 99_900n)].every((l) => day4.msgs[0]!.includes(l)),
  `day 4, 04:30: reverse day 2, the message names 17.4 (the head through the books are exact, the sell of ${qs} sh and the buy of ${nb} sh are in it): ${day4.msgs[0]}`)
  c.ok(detail.plan.kind === 'reverse' && detail.plan.reverseDay === 2 && detail.plan.reverseAboveTenths === 174, 'the plan is reverse day 2 with the threshold 174')

  const held = await check(k, null)
  c.ok(held.flip === null && held.deferrable === false && held.date === R(5) && held.closeFixed === true && held.aboveTenths === 190,
    `the same check after the orders went out judges day 5 on the books as they stand, without day 4's close: flip null: ${JSON.stringify(held)}`)
  const parts = await partsText(k, R(4))
  const since = await mark(k)
  const saved = await save(k, null, 'next')
  const body = await jsonOf(saved)
  const gone = await since()
  c.ok(saved.status === 200 && body.orders === null && gone.msgs.length === 0 && gone.rows === 0 && (await partsText(k, R(4))) === parts,
    "the save with reverseFrom 'next' -> 200 { orders: null }: no message, no new log row, the stored parts unchanged")
  const plan = (await k.detail()).plan
  c.ok(plan.kind === 'reverse' && plan.reverseDay === 2 && plan.reverseAboveTenths === 174 && (await k.detail()).sent === 'same', "today's plan is still reverse day 2 with 174, and its orders stand")
  c.ok(JSON.stringify(await changes(k)) === JSON.stringify([[R(3), 174], [R(5), null]]), 'ib_reverse_changes has (day 3, 174) and (day 5, null)')
  await k.settle(R(4))
}

// ---- day 5: later saves before the 04:30 job, while no part of the day is fixed; then normal mode again ---------------------------------------
async function normalAgain(k: IbKit): Promise<void> {
  const { c } = k
  await k.evening(R(4)) // without day 4's close the plan is blocked `no-close` and the choice of day is not honoured
  k.clock(R(5), '04:00')
  const next = await save(k, 180, 'next')
  c.ok(next.status === 200 && (await jsonOf(next)).orders === null && JSON.stringify(await changes(k)) === JSON.stringify([[R(3), 174], [R(5), null], [R(6), 180]]), 'a save of 180 with reverseFrom next writes (day 6, 180) and answers { orders: null }')
  await takeBackOnDay5(k)
  const quiet = await check(k, 185)
  c.ok(quiet.flip === null && quiet.aboveTenths === 185 && quiet.date === R(5) && quiet.closeFixed === false, `T 17.5 is not above 18.5: the check says flip null: ${JSON.stringify(quiet)}`)
  const since = await mark(k)
  const saved = await save(k, 185)
  const body = await jsonOf(saved)
  const nothing = await since()
  c.ok(saved.status === 200 && body.orders === null && nothing.msgs.length === 0 && nothing.rows === 0 && JSON.stringify(await changes(k)) === JSON.stringify([[R(3), 174], [R(5), 185]]),
    'a save of 185 with no flip saves at once: it deletes the day-6 row, replaces the day-5 row and sends nothing')

  const day5 = await morning(k, R(5))
  k.clock(R(5), '10:00')
  const text5 = joined(day5.msgs)
  const done = await k.detail()
  const plan = done.plan
  c.ok(day5.msgs.length === 1 && plan.mode === 'normal' && plan.kind === 'second-half' && plan.reverseDay === 0
    && text5.includes(t('ib-mode', 'en', { mode: t('ib-day-second-half', 'en') })) && k.normalLines(R(5), false).every((l) => text5.includes(l)),
  'day 5: normal mode again (second half), with the normal lines')
  c.ok(done.run.settings.reverseAboveTenths === 185 && plan.reverseAboveTenths === 185 && done.sent === 'same', "the run reads 185 and today's orders are sent on it")
  c.ok(await checkRows(k, R(2), R(5), 'on day 5') === 4, 'the rows of days 2 to 5 all check out')

  const refused = await k.send('POST', `/ib/runs/${k.state.id}/settings`, await saveBody(k, 300, { splits: 40 }))
  const refusedCheck = await k.send('POST', `/ib/runs/${k.state.id}/settings/check`, await saveBody(k, 300, { splits: 40 }))
  const unchanged = (await k.detail()).run.settings
  c.ok(refused.status === 400 && (await jsonOf(refused)).error === 'invalid reverseAboveTenths' && refusedCheck.status === 400
    && JSON.stringify(await changes(k)) === JSON.stringify([[R(3), 174], [R(5), 185]]) && unchanged.splits === SPLITS && unchanged.reverseAboveTenths === 185,
  'splits 40 with 300 fits the next cycle and not this one: 400 invalid reverseAboveTenths on the save and the check, nothing stored (the run still reads 20 splits and 185)')

  await k.settle(R(5))
  await lockedCycle(k)
  const closed = await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })
  c.ok(closed.status === 200 && (await k.detail()).run.status === 'closed', 'the run is closed')
  await closedRefusal(k)
}
