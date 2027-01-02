/**
 * A split whose ratio is corrected, the last Infinite Buying step of the operator e2e: one run on a ticker of its own (IBSA: 20 splits, pool 2000.00, cost 0)
 * over three trading days after the split morning story's last, through the real HTTP app, the real 04:30 job family and the real split recorder, wired as
 * main.ts wires it (the owner is told, then the after-split steps run). The closes as traded: 10.00 the day before day 1 and on day 1, 3.40 on day 2 and
 * 3.45 on day 3; the pre-market prices 10.00, 5.02 (the day's reference, stored at 04:30) and 3.42; day 2's high is 6.00, above the take-profit sent
 * that day.
 *   day 1      the first buy is sent; 100 shares are typed at 10.00
 *   day 2      04:30: the provider reports a 2-for-1 split dated the day: recorded, which pauses the run; the split is asked about and announced; the
 *              owner's Resume at 04:45 sends the orders on 200 shares (the split shown as assumed);
 *              10:00: the provider says 3-for-1: the next close request amends it, which pauses the run again: one message names the corrected
 *              ratio and lists the orders to cancel, then the record's notice; the day is cancelled; the parts stay as sent, no orders go out
 *              again and "Resend" answers 409
 *   day 3      the run is still paused at 04:30; his Resume sends the day's orders on 300 shares and nothing of the amendment; day 2, cancelled,
 *              takes no settle (422 `ib-day-not-assumed`) and its void orders never reach the books
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { splitOrderText } from '../packages/telegram/src/split-pause'
import { renderSplitRecorded } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { fetchCloseOutcome } from '../apps/server/src/pipeline/close'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { orderLine, partsOf, sentOf } from './e2e-ib-assumed-kit'
import { fillsOf, marksOf } from './e2e-ib-capture-kit'
import { cancelText, checkOrders, checkVoidDay, markOf, partsText } from './e2e-ib-day-kit'
import { makeIbKit, SPLITS, usd, type IbKit } from './e2e-ib-kit'
import { M } from './e2e-ib-split-morning'
import { closeOthers } from './e2e-split-calendar-ib'

const SA = 'IBSA'
const NAME = 'E2E IB corrected split'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const days: ISODate[] = [nextTradingDay(M(3))]
while (days.length < 3) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 3), from the one after the split morning story's last. */
export const A = (n: number): ISODate => days[n - 1]!

/**
 * The rows of day 3 but for the ladder, on 300 sh bought for 1000.00 (avg 3.3333, T 10 of 20 splits, the second half): the star price is the
 * average to the cent, 3.33; the day buys 1000.00 / 10, 30 sh at one cent less; a quarter of 75 at the star; 225 at 1.15 x the average, up to the cent.
 */
const DAY_3 = [
  { side: 'buy', type: 'loc', kind: 'main', shares: 30, price: '3.32' },
  { side: 'sell', type: 'loc', kind: 'quarter', shares: 75, price: '3.33' },
  { side: 'sell', type: 'limit', kind: 'take-profit', shares: 225, price: '3.84' },
].map((o) => orderLine({ ...o, price: usd(o.price).toString(), remarks: [] } as Parameters<typeof orderLine>[0]))

const head = (date: ISODate): string => t('ib-orders-head', 'en', { name: NAME, ticker: SA, date, cycle: 1 })

/** The story's clock: New York wall time `hhmm` on `day` (the days fall in daylight time, UTC-4, where the kit's own clock is fixed to EST). */
function clock(http: HttpDeps, day: ISODate, hhmm: string): void {
  const [h, m] = hhmm.split(':').map(Number)
  const at = new Date(`${day}T00:00:00Z`)
  at.setUTCHours(h! + 4, m!)
  http.now = () => at
  http.today = () => day
}

/** The message of the run paused for a split of `num` for 1 on day 2, with `lines` between its head and the share count. */
const pauseText = (id: number, head: 'split-pause-head' | 'split-pause-head-amended', num: number, shares: number, lines: readonly string[] = []): string => {
  const ratio = (n: number) => t('split-pause-ratio', 'en', { num: n, den: 1 })
  const first = t(head, 'en', { ticker: SA, ratio: ratio(num), was: ratio(2), day: A(2), id, name: NAME })
  return [first, ...lines, t('split-pause-ib-recorded', 'en', { shares })].join('\n')
}

/** The owner's Resume at 04:45 of `day`: the one message with the day's orders. */
async function resume(k: IbKit, http: HttpDeps, day: ISODate): Promise<string> {
  clock(http, day, '04:45')
  const before = k.texts().length
  const res = await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'active' })
  const body = await jsonOf(res)
  const msgs = k.texts().slice(before)
  k.c.ok(res.status === 200 && same(body.today, { kind: 'sent', same: false }) && msgs.length === 1 && msgs[0]!.includes(head(day)),
    `PATCH status active at 04:45 -> 200: the orders of ${day} are sent once: ${res.status} ${JSON.stringify(body.today)}`)
  return msgs[0]!
}

/** The 04:30 job family at `hhmm` of `day`, stamping what it sends with the story's clock: its counts and the new messages about the ticker. */
async function morning(k: IbKit, http: HttpDeps, day: ISODate, hhmm = '04:30') {
  clock(http, day, hhmm)
  const before = k.texts().length
  const counts: any = await runIbMorning({ ...k.deps(day), now: () => http.now!() }, { kind: 'early' })
  return { counts, msgs: k.texts().slice(before) }
}

const dayRows = async (k: IbKit, day: ISODate): Promise<string[]> => (await k.log()).filter((e) => e.tradeDate === day).map((e) => e.kind).sort()

export async function checkIbSplitAmend(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const closes = { [prevTradingDay(A(1))]: '10.00', [A(1)]: '10.00', [A(2)]: '3.40', [A(3)]: '3.45' }
  const splits: Record<string, { numerator: number; denominator: number }> = {}
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: SA, name: NAME, closes, highs: { [A(2)]: '6.00' }, pre: { [A(1)]: '10.00', [A(2)]: '5.02', [A(3)]: '3.42' }, splits })
  k.install()
  try {
    clock(http, A(1), '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name: NAME, ticker: SA, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, `POST /api/ib/runs ${SA} (20 splits, pool 2000.00, cost 0) -> 201`)
    k.state.id = ((await jsonOf(created)) as { id: number }).id
    const id = k.state.id

    // ---- day 1: the first buy is sent and 100 shares are typed at 10.00
    const day1 = await morning(k, http, A(1))
    c.ok(day1.counts.sent === 1 && day1.msgs.length === 1 && day1.msgs[0]!.includes(head(A(1))), `day 1: the first buy is sent: ${JSON.stringify(day1.counts)}`)
    clock(http, A(1), '10:00')
    await k.book('buy', 100, '10.00', A(1))

    // ---- day 2, 04:30: the provider reports a 2-for-1 split dated the day: the run is paused for it, and resumed at 04:45
    splits[A(2)] = { numerator: 2, denominator: 1 }
    const day2 = await morning(k, http, A(2))
    const recordedView = { ticker: SA, effectiveOn: A(2), replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], paused: [{ id, name: NAME }], answerDiffers: [], nearOwnerSplit: null }
    const recorded = renderSplitRecorded({ ...recordedView, numerator: 2, denominator: 1 }, 'en')
    c.ok(day2.counts.sent === 0 && day2.counts.paused === 1 && same(day2.msgs, [pauseText(id, 'split-pause-head', 2, 200), recorded]),
      `day 2, 04:30: the split is recorded, the run is paused for it and both are told once, no orders: ${JSON.stringify(day2.msgs)}`)
    const orders = await resume(k, http, A(2))
    const sentOn200 = await k.detail()
    c.ok(sentOn200.books.shares === 200 && sentOn200.sent === 'same' && same(await dayRows(k, A(2)), ['morning', 'paused']) && /\b150\b/.test(orders),
      `the run page holds 200 shares as sent, and the take-profit row sells 150 of them: ${sentOn200.books.shares}`)
    const parts = await partsText(k, A(2))
    const onTwoForOne = await sentOf(k, A(2))

    // ---- day 2, 10:00: the provider says 3-for-1; the next close request amends the record
    clock(http, A(2), '10:00')
    splits[A(2)] = { numerator: 3, denominator: 1 }
    const before = k.texts().length
    const webBeforeAmend = k.httpSent.length
    const outcome = await fetchCloseOutcome({ ...k.deps(A(2)), now: () => http.now!() }, SA, A(2))
    const msgs = k.texts().slice(before)
    c.ok(outcome.checked?.closeDate === A(1) && !outcome.splitsPending, `a close request of ${A(2)} stores the close of ${A(1)} on the corrected basis`)
    const notice = renderSplitRecorded({ ...recordedView, numerator: 3, denominator: 1, refreshed: true, amendedFrom: { numerator: 2, denominator: 1 }, older: [] }, 'en')
    // The take-profit is named first, then the day's other orders as the message had them.
    const out = [...onTwoForOne.filter((o) => o.type === 'limit'), ...onTwoForOne.filter((o) => o.type !== 'limit')]
      .map((o) => splitOrderText({ side: o.side as 'buy' | 'sell', type: o.type as 'loc' | 'limit', shares: o.shares, price: BigInt(o.price!) }, 'en')).join(', ')
    const asked = pauseText(id, 'split-pause-head-amended', 3, 300, [t('split-pause-cancel', 'en', { orders: out }), t('split-pause-filled', 'en')])
    c.ok(same(msgs, [asked, notice]) && k.httpSent.length === webBeforeAmend,
      `the amendment sends exactly two messages, that the run is paused with the orders to cancel and then the notice, and no orders message: ${JSON.stringify(msgs)}`)
    const amendedPage = await k.detail()
    const mark = await markOf(k, A(2))
    c.ok(amendedPage.books.shares === 300 && amendedPage.sent === 'none' && amendedPage.plan.blocked === 'paused' && amendedPage.run.status === 'paused' && amendedPage.splitHold?.found === 'recorded' && amendedPage.plan.orders.length === 0 && mark?.by.cause === 'split' && mark.by.splitOn === A(2)
      && (await partsText(k, A(2))) === parts && same(await dayRows(k, A(2)), ['cancelled', 'morning', 'paused']), 'the run page holds 300 shares and the run paused for the split; the day is marked cancelled by the split and its parts are as sent')
    const later = await morning(k, http, A(2), '11:00')
    const webBefore = k.httpSent.length
    const resent = await k.send('POST', `/ib/runs/${id}/resend`)
    const refusal = await jsonOf(resent)
    c.ok(later.msgs.length === 0 && later.counts.sent === 0 && later.counts.failed === 0 && resent.status === 409 && refusal.error === 'ib-nothing-to-send' && k.httpSent.length === webBefore
      && (await partsText(k, A(2))) === parts && same(await dayRows(k, A(2)), ['cancelled', 'morning', 'paused']),
      `a later pass sends nothing and "Resend" -> 409 ib-nothing-to-send: ${JSON.stringify(later.counts)} ${resent.status}`)
    const stored = (await http.repos.priceSplitRepo.listForTicker(SA)).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`)
    c.ok(same(stored, [`${A(2)} 3:1 provider`]), 'the recorded split reads 3:1')

    // ---- day 3: the day's orders, and nothing of the amendment
    const cash = amendedPage.books.cashCents as number
    clock(http, A(2), '17:10')
    const settled = await k.send('PUT', `/ib/runs/${id}/assumed/${A(2)}`, { fills: [] })
    const notAssumed = await jsonOf(settled)
    c.ok(settled.status === 422 && notAssumed.error === 'ib-day-not-assumed' && (await fillsOf(k)).length === 1 && (await marksOf(k)).length === 0,
      `a settle of the cancelled day -> 422 ib-day-not-assumed, nothing written: ${settled.status} ${JSON.stringify(notAssumed)}`)
    const day3 = await morning(k, http, A(3))
    c.ok(day3.counts.sent === 0 && day3.counts.paused === 1 && day3.msgs.length === 0, `day 3: the 04:30 pass counts the run still paused: ${JSON.stringify(day3.msgs)}`)
    const list3 = await resume(k, http, A(3))
    c.ok(!list3.includes('These replace the orders sent earlier today.') && same(await dayRows(k, A(2)), ['cancelled', 'morning', 'paused'])
      && (await partsText(k, A(2))) === parts && (await partsOf(k, A(2))).length === 2, 'day 3 gets its own orders only, and day 2 has no row more')
    await checkOrders(k, A(3), list3, DAY_3)
    await checkVoidDay(k, A(2), { shares: 300, cashCents: cash }, 'reached')
    await k.evening(A(3))
    await k.settle(A(3))
    await checkVoidDay(k, A(2), { shares: 300, cashCents: cash }, 'reached')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'closed' })).status === 200, `the run of ${SA} is closed`)
  } finally {
    k.restore()
  }
}
