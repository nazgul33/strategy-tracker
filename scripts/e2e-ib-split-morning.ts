/**
 * A split on its own morning, the last Infinite Buying step of the operator e2e (G2): one run on a ticker of its own (IBSM: 20 splits, pool 2000.00,
 * cost 0) over three trading days after the fills step's last, through the real HTTP app and the real 04:30 job family. The closes: 10.00 the day
 * before day 1 and on day 1, 5.00 on day 2; the pre-market prices: 10.00 on day 1, none at 04:30 on day 2 (5.02 from 05:00) and 4.00 on day 3.
 *   day 1      the first buy is sent on the pre-market price; 100 shares are typed at 10.00
 *   day 2      04:30: no price, so provisional orders go out; 05:00: the pre-market price 5.02 against the last close 10.00 holds the run (hold trigger
 *              `premarket`), one message with the cancel line and no replacement; the owner answers "no split" (dated the hold's own day, the plan is
 *              final on 5.02); a split entered for that day is refused while the "no split" stands (409 `ib-split-answer-exists`) and replaces it
 *              when asked to; its answer is taken back and "fix shares and price" books 199 shares with 5.02 of cash for the fraction
 *   day 3      the pre-market price 4.00 is 4/5 of the last close 5.00: the orders go out and one `ib-split-fraction` message says what it may be
 * The story books nothing after day 1 but the corrections, and settles days 2 and 3 as nothing filled (`k.settle`), so that none of their orders is assumed.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { runIbMorning, type IbMorningResult } from '../apps/server/src/pipeline/ib-day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { F } from './e2e-ib-fills-kit'
import { makeIbKit, px, SPLITS, usd, type IbKit } from './e2e-ib-kit'
import { closeOthers } from './e2e-split-calendar-ib'

const SM = 'IBSM'
const SM_NAME = 'E2E IB split morning'
const POOL_CENTS = 200_000
const FRACTION_CENTS = 502
const days: ISODate[] = [nextTradingDay(F(9))]
while (days.length < 3) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 3), from the one after the fills step's last. */
export const M = (n: number): ISODate => days[n - 1]!

const head = (date: ISODate): string => t('ib-orders-head', 'en', { name: SM_NAME, ticker: SM, date, cycle: 1 })

/**
 * The story's clock: New York wall time `hhmm` on `day`. The days of this story fall in daylight time (EDT, UTC-4), where the IB kit's own clock
 * is fixed to EST (UTC-5), so that its "04:30" would read 05:30 New York in the hold message's cancel line.
 */
function clock(http: HttpDeps, day: ISODate, hhmm: string): void {
  const [h, m] = hhmm.split(':').map(Number)
  const at = new Date(`${day}T00:00:00Z`)
  at.setUTCHours(h! + 4, m!)
  http.now = () => at
  http.today = () => day
}

export async function checkIbSplitMorning(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const closes = { [prevTradingDay(M(1))]: '10.00', [M(1)]: '10.00', [M(2)]: '5.00' }
  const pre: Record<string, string> = { [M(1)]: '10.00', [M(3)]: '4.00' }
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: SM, name: SM_NAME, closes, highs: {}, pre, splits: {} })
  k.install()
  try {
    await firstBuy(k, http)
    await jumpHold(k, http, pre)
    const owner = await noSplitThenSplit(k, http)
    await fixWithCash(k, owner)
    await fractionNotice(k, http)
  } finally {
    k.restore()
  }
}

/** Day 1: the run is created and the first buy sent on the pre-market price; 100 shares are typed at 10.00. */
async function firstBuy(k: IbKit, http: HttpDeps): Promise<void> {
  const { c } = k
  clock(http, M(1), '04:00')
  await closeOthers(k)
  const created = await k.send('POST', '/ib/runs', { name: SM_NAME, ticker: SM, poolCents: POOL_CENTS, splits: SPLITS, compounding: false, costPpm: 0 })
  c.ok(created.status === 201, `POST /api/ib/runs ${SM} (20 splits, pool 2000.00, cost 0) -> 201`)
  k.state.id = ((await jsonOf(created)) as { id: number }).id
  const day1 = await morning(k, http, M(1))
  c.ok(day1.counts.sent === 1 && day1.msgs.length === 1 && day1.msgs[0]!.includes(head(M(1))), `day 1: the first buy is sent: ${JSON.stringify(day1.counts)}`)
  clock(http, M(1), '10:00')
  await k.book('buy', 100, '10.00', M(1))
}

/** Day 2: provisional orders at 04:30, then the pre-market price 5.02 holds the run at 05:00. */
async function jumpHold(k: IbKit, http: HttpDeps, pre: Record<string, string>): Promise<void> {
  const { c } = k
  const id = k.state.id
  const first = await morning(k, http, M(2))
  const provisional = (await k.detail()).plan
  c.ok(first.counts.sent === 1 && first.msgs.length === 1 && first.msgs[0]!.includes(head(M(2))) && provisional.provisional === true,
    `day 2, 04:30: no pre-market price yet, so provisional orders go out on the last close: ${JSON.stringify(first.counts)}`)

  pre[M(2)] = '5.02'
  const held = await morning(k, http, M(2), false, '05:00')
  const detail = await k.detail()
  const holds = await k.repos.ibHoldRepo.listForRun(id)
  c.ok(held.counts.sent === 0 && held.counts.paused === 0 && held.counts.skipped === 0 && held.counts.failed === 0,
    `day 2, 05:00: the pass counts nothing, the hold is the price step's: ${JSON.stringify(held.counts)}`)
  c.ok(detail.run.holdReason === 'split-suspected' && detail.run.status === 'paused' && detail.splitHold.trigger === 'premarket' && detail.splitHold.splitOn === M(2),
    `the run reads holdReason split-suspected and its hold trigger premarket, for ${M(2)}`)
  const mine = holds.filter((h) => h.toDate === null)
  c.ok(mine.length === 1 && mine[0]!.splitTrigger === 'premarket' && mine[0]!.priceBefore === usd('10.00') && mine[0]!.priceAfter === usd('5.02'),
    `ib_holds has one open hold: trigger premarket, ${px(usd('10.00'))} -> ${px(usd('5.02'))}`)
  const expected = [
    t('ib-split-head-premarket', 'en', { name: SM_NAME, ticker: SM }),
    t('ib-split-premarket', 'en', { lastDate: M(1), lastClose: px(usd('10.00')), date: M(2), price: px(usd('5.02')) }),
    t('ib-split-sent-cancel', 'en', { time: '04:30' }),
    t('ib-split-answer', 'en'),
  ]
  c.ok(held.msgs.length === 1 && held.msgs[0] === expected.join('\n'), `one message: the head, both prices, the cancel line naming 04:30 and the answer line: ${held.msgs[0]}`)
  const rows = (await k.log()).filter((e) => e.tradeDate === M(2) && (e.kind === 'morning' || e.kind === 'resend'))
  c.ok(rows.length === 1 && rows[0].kind === 'morning', 'day 2 has one sent row, no replacement went out')
}

/** "No split" for the hold (dated the hold's day), then a split for that day replaces it; the 06:00 pass raises nothing. */
async function noSplitThenSplit(k: IbKit, http: HttpDeps): Promise<{ splitId: number }> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const sentBefore = k.httpSent.length
  const none = await k.send('POST', `${runs}/corrections`, { kind: 'none' })
  const noneId = (await jsonOf(none)).id as number
  const answered = await k.detail()
  const corrections = (await k.get(`${runs}/corrections`)) as any[]
  c.ok(none.status === 201 && corrections.length === 1 && corrections[0].kind === 'none' && corrections[0].effectiveOn === M(2)
    && answered.run.status === 'active' && answered.run.holdReason === null && answered.plan.provisional === false && answered.plan.ref.price === usd('5.02').toString() && answered.books.shares === 100,
  `"no split" with no date -> 201, dated ${M(2)}: the run is active and its plan is final on ${px(usd('5.02'))} with 100 sh`)
  const six = await morning(k, http, M(2), false, '06:00')
  c.ok(six.msgs.length === 0 && (await k.detail()).run.status === 'active', `the 06:00 pass raises no hold and sends nothing: ${JSON.stringify(six.counts)}`)

  clock(http, M(2), '10:00')
  const body = { effectiveOn: M(2), ratioNum: 2, ratioDen: 1 }
  const refused = await k.send('POST', `${runs}/splits`, body)
  const refusal = await jsonOf(refused)
  const stored = (await k.get(`${runs}/corrections`)) as any[]
  c.ok(refused.status === 409 && refusal.error === 'ib-split-answer-exists' && refusal.answer.kind === 'none' && refusal.answer.id === noneId && stored.length === 1 && stored[0].kind === 'none',
    `POST /splits 2:1 dated ${M(2)} -> 409 ib-split-answer-exists naming the "no split" (#${noneId}); nothing is written`)
  const refusedSent = k.httpSent.length
  const ownerRows = (await k.repos.priceSplitRepo.listForTicker(SM)).filter((s) => s.source === 'owner')
  c.ok(refusedSent === sentBefore && ownerRows.length === 0, `the "no split" answer and the refused split send nothing, and no owner's split row is stored for ${SM}: ${refusedSent - sentBefore} sent, ${ownerRows.length} owner rows`)
  const replaced = await k.send('POST', `${runs}/splits`, { ...body, replaceAnswer: noneId })
  const result = await jsonOf(replaced)
  const after = (await k.get(`${runs}/corrections`)) as any[]
  const split = await k.detail()
  c.ok(replaced.status === 201 && result.applied === true && result.replaced === noneId && after.length === 1 && after[0].kind === 'split' && after[0].id === result.id && split.books.shares === 200,
    `the same post with replaceAnswer ${noneId} -> 201 { applied, replaced }: no "no split" is left, the books hold ${split.books.shares} sh`)
  const resent = await sendOnce(k, 'POST', `${runs}/resend`)
  c.ok(resent.status === 200 && resent.msgs.length === 1 && resent.msgs[0]!.includes(head(M(2))), `"Resend" sends the orders once: ${resent.status} ${JSON.stringify(resent.msgs)}`)
  return { splitId: result.id as number }
}

/** The split answer is taken back and "fix shares and price" books 199 shares with the cash of the fraction. */
async function fixWithCash(k: IbKit, owner: { splitId: number }): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const before = await k.detail()
  const back = await k.send('DELETE', `${runs}/corrections/${owner.splitId}`)
  const fix = await k.send('POST', `${runs}/corrections`, { kind: 'manual', effectiveOn: M(2), shares: 199, avgPrice: '5.00', amountCents: FRACTION_CENTS })
  const after = await k.detail()
  const rows = (await k.get(`${runs}/corrections`)) as any[]
  c.ok(back.status === 204 && fix.status === 201 && after.books.shares === 199 && after.books.cashCents === before.books.cashCents + FRACTION_CENTS && after.plan.t === before.plan.t,
    `the answer taken back, then "fix shares and price" with 5.02 for the fraction -> 201: ${after.books.shares} sh, cash ${before.books.cashCents} -> ${after.books.cashCents}c, T ${after.plan.t} unchanged`)
  c.ok(rows.length === 1 && rows[0].kind === 'manual' && rows[0].amountCents === FRACTION_CENTS, `the Corrections tab's row carries the cash: ${JSON.stringify(rows.map((r) => [r.kind, r.amountCents]))}`)
  await k.settle(M(2))
}

/** Day 3: the pre-market price is 4/5 of the last close, which no split band holds: one notice, orders as planned, no second notice. */
async function fractionNotice(k: IbKit, http: HttpDeps): Promise<void> {
  const { c } = k
  const day3 = await morning(k, http, M(3))
  const fraction = t('ib-split-fraction', 'en', { ticker: SM, num: 5, den: 4, date: M(3), before: px(usd('5.00')), after: px(usd('4.00')), runs: `#${k.state.id} ${SM_NAME}` })
  const orders = day3.msgs.filter((m) => m.includes(head(M(3))))
  c.ok(day3.counts.sent === 1 && day3.counts.paused === 0 && day3.msgs.length === 2 && orders.length === 1 && day3.msgs.filter((m) => m === fraction).length === 1,
    `day 3: the orders go out and one notice says it may be a 5-for-4 split: ${JSON.stringify(day3.counts)}`)
  const again = await morning(k, http, M(3), false, '05:00')
  const detail = await k.detail()
  c.ok(again.msgs.length === 0 && again.counts.sent === 0 && detail.run.status === 'active' && detail.run.holdReason === null, 'the 05:00 pass sends no second notice')
  clock(http, M(3), '10:00')
  await k.settle(M(3))
  const closed = await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })
  c.ok(closed.status === 200 && (await k.detail()).run.status === 'closed', 'the run is closed')
}

/** One web call and the messages it sent (the web routes' own send, kept apart from the job's). */
async function sendOnce(k: IbKit, method: string, path: string) {
  const before = k.httpSent.length
  const res = await k.send(method, path)
  return { status: res.status, msgs: k.httpSent.slice(before) }
}

/** The 04:30 job family at `hhmm` of `day`, stamping what it sends with the story's clock (as the app stamps a sent row with the job's own): its counts and the new messages. */
async function morning(k: IbKit, http: HttpDeps, day: ISODate, last = false, hhmm = '04:30') {
  clock(http, day, hhmm)
  const before = k.texts().length
  const result: IbMorningResult = await runIbMorning({ ...k.deps(day), now: () => http.now!() }, { kind: last ? 'retry' : 'early' })
  if (typeof result === 'string') throw new Error(`the ${hhmm} pass of ${day} ended as "${result}"`)
  const counts = result
  return { counts, msgs: k.texts().slice(before) }
}
