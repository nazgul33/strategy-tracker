/**
 * The reverse threshold of an Infinite Buying run, the last Infinite Buying step of the operator e2e: one run on a ticker of its own (IBRV: 20 splits,
 * pool 2000.00, cost 0, every close and pre-market price 10.00, 175 shares typed on day 1 at 10.00, so T is 17.500 from day 2 on) over four trading
 * days after the candles step's last, through the real HTTP app and the real 04:30 job. The run has no threshold of its own (N - 1 = 19.0 holds).
 *   day 2  the plan is second half; the check route says a threshold of 17.5 changes nothing and one of 17.4 enters reverse mode; the save "now"
 *          sends the replacing orders once (a resend row, the reason line names 17.4) and both rows of the day still check out
 *   day 3  reverse day 2; the check says that leaving the threshold empty leaves reverse mode; the save "from the next trading day" sends nothing and
 *          writes a change dated day 4
 *   day 4  normal mode again (returned); the rows of days 2 to 4 check out; a change dated day 5 is written and then deleted by a save with no
 *          flip, which replaces the day-4 row; a threshold that does not fit the splits is refused; the run is closed
 * The story books nothing after day 1: each day it does not book is settled as nothing filled, so that no order of it is assumed.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { formatUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { morning } from './e2e-ib-assumed-kit'
import { S } from './e2e-ib-candles-kit'
import { joined, makeIbKit, px, row, SPLITS, type IbKit } from './e2e-ib-kit'
import { closeOthers } from './e2e-split-calendar-ib'

const RV = 'IBRV'
const RV_NAME = 'E2E IB reverse'
const POOL_CENTS = 200_000
const days: ISODate[] = [nextTradingDay(S(13))]
while (days.length < 5) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 5; day 5 is only a date a change is dated). */
const R = (n: number): ISODate => days[n - 1]!
/** 2000.00 less 175 sh at 10.00. */
const CASH_CENTS = 25_000
const usd = (cents: number): string => '$' + formatUsd(BigInt(cents) * 100n)

export async function checkIbReverse(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const closes = Object.fromEntries([prevTradingDay(R(1)), R(1), R(2), R(3), R(4)].map((d) => [d, '10.00']))
  const pre = Object.fromEntries([R(1), R(2), R(3), R(4)].map((d) => [d, '10.00']))
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: RV, name: RV_NAME, closes, highs: {}, pre, splits: {} })
  k.install()
  try {
    await firstDays(k)
    await reverseNow(k)
    await reverseNextDay(k)
    await normalAgain(k)
  } finally {
    k.restore()
  }
}

// ---- the helpers ---------------------------------------------------------------------------------------------------------------------------
/** The whole proposed save: the run's settings and fee rate with the threshold given (null: empty), and what else the caller adds. */
async function saveBody(k: IbKit, tenths: number | null, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const { run } = await k.detail()
  return { ...run.settings, costPpm: run.costPpm, reverseAboveTenths: tenths, ...extra }
}
const check = async (k: IbKit, tenths: number | null) => jsonOf(await k.send('POST', `/ib/runs/${k.state.id}/settings/check`, await saveBody(k, tenths)))
const save = async (k: IbKit, tenths: number | null, reverseFrom?: 'now' | 'next') =>
  k.send('POST', `/ib/runs/${k.state.id}/settings`, await saveBody(k, tenths, reverseFrom === undefined ? {} : { reverseFrom }))

/** The change rows of the run's cycle 1 as [day, tenths]. */
async function changes(k: IbKit): Promise<[ISODate, number | null][]> {
  const cycle = ((await k.get(`/ib/runs/${k.state.id}/cycles`)) as { id: number; seq: number }[]).find((x) => x.seq === 1)!
  const rows = await k.repos.ibReverseChangeRepo.listForRun(k.state.id)
  return rows.filter((r) => r.cycleId === cycle.id).map((r) => [r.effectiveOn, r.reverseAboveTenths])
}

/** What an action sent: the messages (the routes' and the job's) and the log rows written since the mark. */
async function mark(k: IbKit) {
  const web = k.httpSent.length
  const texts = k.texts().length
  const rows = (await k.log()).length
  return async () => ({ msgs: [...k.httpSent.slice(web), ...k.texts().slice(texts)], rows: (await k.log()).length - rows })
}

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

/** An orders message of the story, whole: head, the replace line when it is one, the mode line and what follows, built from the catalog. */
function wholeMessage(date: ISODate, replace: boolean, modeLine: string, star: bigint, cashCents: number, orders: string[]): string {
  return joined([
    t('ib-orders-head', 'en', { name: RV_NAME, ticker: RV, date, cycle: 1 }), ...(replace ? [t('ib-orders-replace', 'en')] : []), modeLine, t('ib-t-line', 'en', { t: '17.500', splits: SPLITS }),
    t('ib-star-reverse', 'en', { price: px(star) }), t('ib-last-close', 'en', { price: '$10.00' }), t('ib-ref-premarket', 'en', { price: '$10.00' }),
    t('ib-books', 'en', { cash: usd(cashCents), shares: 175, avg: '$10.00' }), ...orders,
    t('ib-warn-short-closes', 'en'), // only two or three closes are stored on these days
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

// ---- day 2: the check, then the save "now" ----------------------------------------------------------------------------------------------------
async function reverseNow(k: IbKit): Promise<void> {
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
  c.ok(same.flip === null && same.deferrable === false && same.date === R(2) && same.t === '17.500' && same.aboveTenths === 175, `POST /settings/check with 175 -> flip null: ${JSON.stringify(same)}`)
  const enters = await check(k, 174)
  c.ok(enters.flip === 'enters' && enters.deferrable === true && enters.t === '17.500' && enters.date === R(2) && enters.reverseDay === 1 && enters.aboveTenths === 174,
    `POST /settings/check with 174 -> { flip: 'enters', t: '17.500' }: ${JSON.stringify(enters)}`)
  c.ok((await changes(k)).length === 0 && (await k.detail()).plan.kind === 'second-half', 'the checks wrote nothing: no change row, the plan is still second half')

  const sentBefore = await mark(k)
  const saved = await save(k, 174, 'now')
  const body = await jsonOf(saved)
  c.ok(saved.status === 200 && body.resent === true, `the save of 174 with reverseFrom 'now' -> 200 { resent: true }: ${JSON.stringify(body)}`)
  const since = await sentBefore()
  const qs = BigInt(Math.floor((2 * 175) / SPLITS))
  const modeLine = t('ib-mode-reverse', 'en', { day: 1, since: R(2), why: t('ib-why-t-above', 'en', { above: '17.4' }) })
  c.ok(since.msgs.length === 1 && since.msgs[0] === wholeMessage(R(2), true, modeLine, 100_000n, CASH_CENTS, [row('sell', 'moc', 'reverse-sell', qs, null)]),
    `one message, whole: it replaces the earlier orders, names "because T went above 17.4" and has the market-on-close sell of ${qs} sh: ${since.msgs[0]}`)
  const rows = await rowsOf(k, R(2))
  c.ok(since.rows === 1 && rows.filter((r) => r === 'resend').length === 1 && rows.filter((r) => r === 'morning').length === 1, `a resend row is written beside the morning row: ${rows.join(', ')}`)
  const after = await k.detail()
  c.ok(after.plan.kind === 'reverse' && after.plan.reverseDay === 1 && after.plan.reverseEnteredOn === R(2) && after.plan.reverseAboveTenths === 174 && after.sent === 'same',
    "the plan is reverse day 1, entered on day 2 with the threshold 174, and the orders sent are the plan's: sent 'same'")
  c.ok(after.run.settings.reverseAboveTenths === 174 && JSON.stringify(await changes(k)) === JSON.stringify([[R(2), 174]]), "the run's settings read 174 and ib_reverse_changes has (cycle 1, day 2, 174)")
  c.ok(await checkRows(k, R(2), R(2), 'after the change') === 2, 'the morning row and the resend row of day 2 both check out')
  await k.settle(R(2))
}

// ---- day 3: reverse day 2; the save from the next trading day ---------------------------------------------------------------------------------
async function reverseNextDay(k: IbKit): Promise<void> {
  const { c } = k
  const day3 = await morning(k, R(3))
  k.clock(R(3), '10:00')
  const detail = await k.detail()
  const qs = BigInt(Math.floor((2 * 175) / SPLITS))
  const nb = (BigInt(CASH_CENTS) * 25n) / 99_900n
  const modeLine = t('ib-mode-reverse', 'en', { day: 2, since: R(2), why: t('ib-why-t-above', 'en', { above: '17.4' }) })
  const top = wholeMessage(R(3), false, modeLine, 100_000n, CASH_CENTS, []).split('\n').slice(0, -1).join('\n')
  c.ok(day3.msgs.length === 1 && day3.msgs[0]!.startsWith(top + '\n') && day3.msgs[0]!.endsWith('\n' + t('ib-warn-short-closes', 'en'))
    && [row('sell', 'loc', 'reverse-sell', qs, 100_000n), row('buy', 'loc', 'reverse-buy', nb, 99_900n)].every((l) => day3.msgs[0]!.includes(l)),
  `day 3, 04:30: reverse day 2, the message names 17.4 (the head through the books are exact, the sell of ${qs} sh and the buy of ${nb} sh are in it): ${day3.msgs[0]}`)
  c.ok(detail.plan.kind === 'reverse' && detail.plan.reverseDay === 2 && detail.plan.reverseAboveTenths === 174, 'the plan is reverse day 2 with the threshold 174')

  const leaves = await check(k, null)
  c.ok(leaves.flip === 'leaves' && leaves.date === R(3) && leaves.aboveTenths === 190, `POST /settings/check with an empty threshold -> flip 'leaves': ${JSON.stringify(leaves)}`)
  const since = await mark(k)
  const saved = await save(k, null, 'next')
  const gone = await since()
  c.ok(saved.status === 204 && gone.msgs.length === 0 && gone.rows === 0, "the save with reverseFrom 'next' -> 204: no message and no new log row")
  const plan = (await k.detail()).plan
  c.ok(plan.kind === 'reverse' && plan.reverseDay === 2 && plan.reverseAboveTenths === 174 && (await k.detail()).sent === 'same', "today's plan is still reverse day 2 with 174, and its orders stand")
  c.ok(JSON.stringify(await changes(k)) === JSON.stringify([[R(2), 174], [R(4), null]]), 'ib_reverse_changes has (day 2, 174) and (day 4, null)')
  await k.settle(R(3))
}

// ---- day 4: normal again; later saves ---------------------------------------------------------------------------------------------------------
async function normalAgain(k: IbKit): Promise<void> {
  const { c } = k
  const day4 = await morning(k, R(4))
  k.clock(R(4), '10:00')
  const text4 = joined(day4.msgs)
  const plan = (await k.detail()).plan
  c.ok(day4.msgs.length === 1 && plan.mode === 'normal' && plan.kind === 'second-half' && plan.returned === true && plan.reverseDay === 0
    && text4.includes(t('ib-mode', 'en', { mode: t('ib-day-second-half', 'en') })) && k.normalLines(R(4), false).every((l) => text4.includes(l)),
  'day 4: normal mode again (second half), flagged as returned, with the normal lines')
  c.ok(await checkRows(k, R(2), R(4), 'on day 4') === 4, 'the rows of days 2 to 4 (day 2 has two) all check out')

  const next = await save(k, 180, 'next')
  c.ok(next.status === 204 && JSON.stringify(await changes(k)) === JSON.stringify([[R(2), 174], [R(4), null], [R(5), 180]]), 'a save of 180 with reverseFrom next writes (day 5, 180)')
  const quiet = await check(k, 185)
  c.ok(quiet.flip === null && quiet.aboveTenths === 185, `T 17.5 is not above 18.5: the check says flip null: ${JSON.stringify(quiet)}`)
  const since = await mark(k)
  const saved = await save(k, 185)
  const nothing = await since()
  c.ok(saved.status === 204 && nothing.msgs.length === 0 && nothing.rows === 0 && JSON.stringify(await changes(k)) === JSON.stringify([[R(2), 174], [R(4), 185]]),
    'a save of 185 with no flip saves at once: it deletes the day-5 row, replaces the day-4 row and sends nothing')
  const done = await k.detail()
  c.ok(done.run.settings.reverseAboveTenths === 185 && done.plan.reverseAboveTenths === 185 && done.plan.kind === 'second-half' && done.sent === 'same', "the run reads 185 and today's plan, with it, is unchanged")

  const refused = await k.send('POST', `/ib/runs/${k.state.id}/settings`, await saveBody(k, 300, { splits: 40 }))
  const refusedCheck = await k.send('POST', `/ib/runs/${k.state.id}/settings/check`, await saveBody(k, 300, { splits: 40 }))
  const unchanged = (await k.detail()).run.settings
  c.ok(refused.status === 400 && (await jsonOf(refused)).error === 'invalid reverseAboveTenths' && refusedCheck.status === 400
    && JSON.stringify(await changes(k)) === JSON.stringify([[R(2), 174], [R(4), 185]]) && unchanged.splits === SPLITS && unchanged.reverseAboveTenths === 185,
  'splits 40 with 300 fits the next cycle and not this one: 400 invalid reverseAboveTenths on the save and the check, nothing stored (the run still reads 20 splits and 185)')

  await k.settle(R(4))
  const closed = await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })
  c.ok(closed.status === 200 && (await k.detail()).run.status === 'closed', 'the run is closed')
}
