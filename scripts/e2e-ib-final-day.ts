/**
 * A day whose orders are final, told from end to end, the last Infinite Buying step of the operator e2e: one run on a ticker of its own (IBFD: 20 splits,
 * pool 2000.00, cost 0) over five trading days after the closed-run story's last, through the real HTTP app and the real 04:30 job, split recorder,
 * settles and boot sweep's backfill. The closes as traded: 40.00 (the day before day 0, days 0 and 1), then 32.00 (days 2, 3 and 4); the provider's
 * 5-for-4 split is dated day 2 and reported from 10:00 of that day; the highs of days 2 and 3 (46.10 and 37.00) are above the take-profit sent that day.
 *   day 0  the run is created, the first buy is sent and 4 sh are typed at 40.00 (the day is settled by fills)
 *   day 1  the orders are fixed in two parts and sent once; a fill typed for day 0 gets the one plain notice; "Resend" sends the stored orders again;
 *          a restart's backfill writes nothing; after the close the day is settled as nothing filled
 *   day 2  the orders are on the new books; a split recorded at 10:00 pauses the run, which cancels the day: "Resend" answers 409; after the close
 *          the owner presses Resume
 *   day 3  the orders are on the split books; the owner pauses at 11:00, which cancels the day, and resumes at 11:30: nothing more is sent
 *   day 4  the orders of days 2 and 3 are in no books; a settings save that moves a ladder price is told once, a second one not again; after the close
 *          the day is settled as nothing filled
 * A cancelled day is checked on the next morning and again once that day's close is stored: its void orders, which the close and high would fill,
 * are in no books.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import type { IbCorrection, IbCycleParams } from '../packages/strategies/src/infinite-buying'
import { t } from '../packages/telegram/src/i18n'
import { splitOrderText } from '../packages/telegram/src/split-pause'
import { renderSplitRecorded } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { backfillDayPlans } from '../apps/server/src/domain/ib/plan-backfill'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { orderLine, px, sentOf, usd } from './e2e-ib-assumed-kit'
import { L } from './e2e-ib-closed'
import { booksChanged, cancelText, checkVoidDay, kindsOf, linesText, markOf, partsText } from './e2e-ib-day-kit'
import { lf } from './e2e-ib-fills-kit'
import { firstBuyOrders, normalOrders, ordersMessage, type MessageSpec } from './e2e-ib-fills-msg'
import { cycle1 as ibtqCycle1, makeIbKit, SPLITS, type IbKit } from './e2e-ib-kit'
import { saveBody } from './e2e-ib-reverse-kit'
import { closeOthers } from './e2e-split-calendar-ib-kit'

const FD = 'IBFD'
const NAME = 'E2E IB final day'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const days: ISODate[] = [nextTradingDay(L(5))]
while (days.length < 5) days.push(nextTradingDay(days.at(-1)!))
/** The story's day n (0 to 4). */
const D = (n: number): ISODate => days[n]!

const CLOSES: Record<string, string> = { [prevTradingDay(D(0))]: '40.00', [D(0)]: '40.00', [D(1)]: '40.00', [D(2)]: '32.00', [D(3)]: '32.00', [D(4)]: '32.00' }
const PRE: Record<string, string> = { [D(0)]: '40.00', [D(1)]: '40.00', [D(2)]: '40.00', [D(3)]: '32.00', [D(4)]: '32.00' }
const HIGHS: Record<string, string> = { [D(2)]: '46.10', [D(3)]: '37.00' }
const cycle: IbCycleParams = { ...ibtqCycle1, startDate: D(0) }
const SPLIT: IbCorrection = { id: 1, kind: 'split', effectiveOn: D(2), ratioNum: 5, ratioDen: 4 }
/** What the orders message says of the split while it is not answered: 8 sh at 40.00 are 10 sh at 32.00. */
const splitLines = (): string[] => [
  t('ib-assumed-split', 'en', { num: 5, den: 4, date: D(2), shares: 10, avg: px(usd('32.00')), sharesBefore: 8, avgBefore: px(usd('40.00')) }),
  t('ib-assumed-split-how', 'en'),
]

/** The story's clock: New York wall time `hhmm` on `day` (the days fall in daylight time, UTC-4, where the kit's own clock is fixed to EST). */
function clock(http: HttpDeps, day: ISODate, hhmm: string): void {
  const [h, m] = hhmm.split(':').map(Number)
  const at = new Date(`${day}T00:00:00Z`)
  at.setUTCHours(h! + 4, m!)
  http.now = () => at
  http.today = () => day
}

/** The 04:30 job family at `hhmm` of `day` (`retry` from 07:00, as the cron table runs it): its counts and the new messages about the ticker. */
async function morning(k: IbKit, http: HttpDeps, day: ISODate, hhmm = '04:30', kind: 'early' | 'retry' = 'early') {
  clock(http, day, hhmm)
  const before = k.texts().length
  const counts: any = await runIbMorning({ ...k.deps(day), now: () => http.now!() }, { kind })
  return { counts, msgs: k.texts().slice(before) }
}

/** What an action sent: the routes' messages and the job's, kept apart. */
function sentSince(k: IbKit) {
  const web = k.httpSent.length
  const job = k.texts().length
  return () => ({ web: k.httpSent.slice(web), job: k.texts().slice(job) })
}
const NOTHING = { web: [] as string[], job: [] as string[] }

/** The day's orders are sent at 04:30: one message, whole, and two stored parts that hold exactly its orders. */
async function sendsDay(k: IbKit, http: HttpDeps, day: ISODate, spec: Omit<MessageSpec, 'date' | 'cycle' | 'params' | 'fills' | 'run'>): Promise<{ message: string; parts: string }> {
  const out = await morning(k, http, day)
  const message = ordersMessage({ date: day, cycle: 1, params: cycle, fills: k.ledger.fills, run: { name: NAME, ticker: FD }, ...spec })
  const parts = (await k.repos.ibDayPlanRepo.forDates(k.state.id, [day])).map((p) => p.part).sort()
  k.c.ok(out.counts.sent === 1 && same(out.msgs, [message]) && same(parts, ['close', 'limit']) && linesText(await sentOf(k, day)) === linesText(spec.orders)
    && (await kindsOf(k, day)) === 'morning',
  `${day} 04:30: the orders are fixed in two parts and go out in one message, whole: ${out.msgs}`)
  return { message, parts: await partsText(k, day) }
}

/** The block of /orders about the run. */
async function ordersBlock(k: IbKit): Promise<string | undefined> {
  const before = k.c.bot.msgs.length
  await k.c.bot.onOrders('chat-1')
  return k.c.bot.msgs.slice(before).flatMap((m) => m.text.split('\n\n')).find((b) => b.startsWith(t('ib-run-line', 'en', { id: k.state.id, ticker: FD })))
}
const voidBlock = (k: IbKit, cause: 'split' | 'pause', day: ISODate): string =>
  [t('ib-run-line', 'en', { id: k.state.id, ticker: FD }), t(`ib-orders-cancelled-${cause}`, 'en', { date: day })].join('\n')

export async function checkIbFinalDay(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const splits: Record<string, { numerator: number; denominator: number }> = {}
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: FD, name: NAME, closes: CLOSES, highs: HIGHS, pre: PRE, splits })
  k.install()
  try {
    await setUp(k, http)
    await lateFill(k, http)
    await splitDay(k, http, splits)
    await pauseDay(k, http)
    await settingsDay(k, http)
    c.ok((await k.send('PATCH', `/ib/runs/${k.state.id}`, { status: 'closed' })).status === 200, `the run of ${FD} is closed`)
  } finally {
    k.restore()
  }
}

/** Day 0: the run, its first buy and 4 sh typed at 40.00. */
async function setUp(k: IbKit, http: HttpDeps): Promise<void> {
  const { c } = k
  clock(http, D(0), '04:00')
  await closeOthers(k)
  const created = await k.send('POST', '/ib/runs', { name: NAME, ticker: FD, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
  c.ok(created.status === 201, `POST /api/ib/runs ${FD} (20 splits, pool 2000.00, cost 0) -> 201`)
  k.state.id = ((await jsonOf(created)) as { id: number }).id
  await sendsDay(k, http, D(0), { last: px(usd('40.00')), ref: px(usd('40.00')), orders: firstBuyOrders(usd('40.00')) })
  clock(http, D(0), '10:00')
  await k.book('buy', 4, '40.00', D(0))
}

/** Day 1: a late fill, "Resend", a restart and the settle. */
async function lateFill(k: IbKit, http: HttpDeps): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const day = D(1)
  const prices = { last: px(usd('40.00')), ref: px(usd('40.00')) }
  const { message, parts } = await sendsDay(k, http, day, { ...prices, orders: normalOrders(cycle, k.ledger.fills, day) })

  clock(http, day, '10:00')
  const late = sentSince(k)
  const typed = await k.send('POST', `${runs}/fills`, { side: 'buy', shares: 4, price: '40.00', filledOn: D(0) })
  lf(k, 'buy', 4, '40.00', D(0))
  const typedBody = await jsonOf(typed)
  const onEight = normalOrders(cycle, k.ledger.fills, day)
  const told = await k.detail()
  c.ok(typed.status === 201 && typeof typedBody.id === 'number' && same(Object.keys(typedBody), ['id']) && same(late(), { web: [booksChanged(k, day)], job: [] }) && (await partsText(k, day)) === parts && told.sent === 'differs' && told.books.shares === 8
    && linesText(told.plan.orders) === linesText(onEight) && linesText(onEight) !== linesText(await sentOf(k, day)) && (await kindsOf(k, day)) === 'changed,morning',
  `a fill typed for ${D(0)} -> 201: the one message is the plain notice, the parts are as sent and the run page plans on 8 sh: ${JSON.stringify(late())}`)

  const again = sentSince(k)
  const resent = await k.send('POST', `${runs}/resend`)
  const body = await jsonOf(resent)
  c.ok(resent.status === 200 && typeof body.logId === 'number' && same({ ...body, logId: 0 }, { logId: 0, sent: true, delivered: true }) && same(again(), { web: [message], job: [] })
    && (await partsText(k, day)) === parts && (await kindsOf(k, day)) === 'changed,morning,resend',
  `"Resend" -> 200: the first message again, text for text, and the parts are as sent: ${JSON.stringify(body)}`)

  const restart = sentSince(k)
  const failures: string[] = []
  const written = await backfillDayPlans(k.repos, (m) => { failures.push(m) })
  c.ok(written === 0 && failures.length === 0 && (await partsText(k, day)) === parts && same(restart(), NOTHING) && (await kindsOf(k, day)) === 'changed,morning,resend',
    `a restart's backfill writes 0 parts and changes nothing: ${written} ${JSON.stringify(failures)}`)

  await settleEmpty(k, http, day, parts)
}

/** After the close of `day`: it is settled as nothing filled, which sends nothing. */
async function settleEmpty(k: IbKit, http: HttpDeps, day: ISODate, parts: string): Promise<void> {
  await k.evening(day)
  clock(http, day, '17:10')
  const settling = sentSince(k)
  const settled = await k.send('PUT', `/ib/runs/${k.state.id}/assumed/${day}`, { fills: [] })
  const body = await jsonOf(settled)
  k.c.ok(settled.status === 201 && same(body, { ids: [], orders: null }) && same(settling(), NOTHING) && (await partsText(k, day)) === parts,
    `${day} is settled as nothing filled -> 201, nothing sent: ${JSON.stringify(body)}`)
}

/** Day 2: a split recorded after the orders went out cancels the day. */
async function splitDay(k: IbKit, http: HttpDeps, splits: Record<string, { numerator: number; denominator: number }>): Promise<void> {
  const { c } = k
  const id = k.state.id
  const day = D(2)
  const { parts } = await sendsDay(k, http, day, { last: px(usd('40.00')), ref: px(usd('40.00')), orders: normalOrders(cycle, k.ledger.fills, day) })
  const orders = await sentOf(k, day)

  clock(http, day, '10:00')
  splits[day] = { numerator: 5, denominator: 4 }
  const recording = sentSince(k)
  await k.recordReported(day)
  const notice = renderSplitRecorded({
    ticker: FD, effectiveOn: day, numerator: 5, denominator: 4, replacedOwner: false, refreshed: true,
    ib: [], ibAnswered: [], ibMismatch: [], held: [], paused: [{ id, name: NAME }], answerDiffers: [], nearOwnerSplit: null, older: [],
  }, 'en')
  const recorded = recording()
  // The take-profit is named first, then the day's other orders as the message had them.
  const out = [...orders.filter((o) => o.type === 'limit'), ...orders.filter((o) => o.type !== 'limit')]
    .map((o) => splitOrderText({ side: o.side as 'buy' | 'sell', type: o.type as 'loc' | 'limit', shares: o.shares, price: BigInt(o.price!) }, 'en')).join(', ')
  const asked = [
    t('split-pause-head', 'en', { ticker: FD, ratio: t('split-pause-ratio', 'en', { num: 5, den: 4 }), day, id, name: NAME }),
    t('split-pause-cancel', 'en', { orders: out }), t('split-pause-filled', 'en'), t('split-pause-ib-recorded', 'en', { shares: 10 }),
  ].join('\n')
  const mark = await markOf(k, day)
  const cancelled = await k.detail()
  c.ok(same(recorded, { web: [], job: [asked, notice] }) && cancelled.run.status === 'paused' && mark?.by.cause === 'split' && mark.by.splitOn === day
    && (await partsText(k, day)) === parts && cancelled.books.shares === 10 && cancelled.plan.blocked === 'paused' && cancelled.plan.orders.length === 0 && cancelled.sent === 'none'
    && (await kindsOf(k, day)) === 'cancelled,morning',
  `10:00: the 5-for-4 split pauses the run: the message with the orders to cancel, whole, then the notice; the day is marked, its parts are as sent and it has no orders: ${JSON.stringify(recorded)}`)
  c.ok((await ordersBlock(k)) === voidBlock(k, 'split', day), '/orders says the orders of the day are void after a split')

  const again = sentSince(k)
  const resent = await k.send('POST', `/ib/runs/${id}/resend`)
  c.ok(resent.status === 409 && same(await jsonOf(resent), { error: 'ib-nothing-to-send' }) && same(again(), NOTHING) && (await partsText(k, day)) === parts, '"Resend" -> 409 ib-nothing-to-send, nothing sent')
  await k.evening(day)
  clock(http, day, '17:10')
  const resuming = sentSince(k)
  const resumed = await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })
  const answer = await jsonOf(resumed)
  c.ok(resumed.status === 200 && same(answer.today, { kind: 'none', why: 'after-close' }) && same(resuming(), NOTHING) && (await k.detail()).run.status === 'active',
    `Resume at 17:10 -> 200: the run goes on and the closed day gets nothing: ${JSON.stringify(answer)}`)
}

/** Day 3: the orders on the split books, then the owner's pause and resume. */
async function pauseDay(k: IbKit, http: HttpDeps): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const day = D(3)
  const { parts } = await sendsDay(k, http, day, {
    last: px(usd('32.00')), ref: px(usd('32.00')), orders: normalOrders(cycle, k.ledger.fills, day, [SPLIT]), corrections: [SPLIT], splits: splitLines(),
  })
  await checkVoidDay(k, D(2), { shares: 10, cashCents: 168_000 }, 'reached')
  const orders = await sentOf(k, day)

  clock(http, day, '11:00')
  const pausing = sentSince(k)
  const paused = await k.send('PATCH', runs, { status: 'paused' })
  c.ok(paused.status === 200 && same(pausing(), { web: [cancelText(k, day, orders, { cause: 'pause' })], job: [] }) && (await markOf(k, day))?.by.cause === 'pause'
    && (await partsText(k, day)) === parts && (await kindsOf(k, day)) === 'cancelled,morning' && (await ordersBlock(k)) === voidBlock(k, 'pause', day),
  'the owner pauses at 11:00: the one message is the cancel message, whole, the day is marked and /orders says its orders are void')

  clock(http, day, '11:30')
  const resuming = sentSince(k)
  const resumed = await k.send('PATCH', runs, { status: 'active' })
  const pass = await morning(k, http, day, '12:00', 'retry')
  const detail = await k.detail()
  c.ok(resumed.status === 200 && pass.counts === 'idle' && same(resuming(), NOTHING) && detail.run.status === 'active' && detail.plan.blocked === 'cancelled'
    && detail.plan.orders.length === 0 && detail.sent === 'none' && (await partsText(k, day)) === parts && (await kindsOf(k, day)) === 'cancelled,morning',
  `resumed at 11:30: no orders, by the resume or by the 12:00 retry pass, which answers idle; the plan is blocked cancelled: ${JSON.stringify(pass.counts)}`)
  await k.evening(day)
  await checkVoidDay(k, D(2), { shares: 10, cashCents: 168_000 }, 'reached')
}

/** Day 4: nothing of the two cancelled days is in the books; a settings save changes the orders' books and is told once. */
async function settingsDay(k: IbKit, http: HttpDeps): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const day = D(4)
  const { parts } = await sendsDay(k, http, day, {
    last: px(usd('32.00')), ref: px(usd('32.00')), orders: normalOrders(cycle, k.ledger.fills, day, [SPLIT]), corrections: [SPLIT], splits: splitLines(),
  })
  await checkVoidDay(k, D(3), { shares: 10, cashCents: 168_000 }, 'reached')
  const orders = await sentOf(k, day)
  // The day buys 100.00: the ladder row is a quarter of it, 25.00, and with a fee of 1 % a quarter of 99.0099, 24.75. The share counts stay.
  const moved = orders.map((o) => (o.kind === 'ladder' ? { ...o, price: usd('24.75').toString() } : o))

  clock(http, day, '10:00')
  const { run } = await k.detail()
  const save = async (costPpm: number) => k.send('POST', `${runs}/settings`, await saveBody(k, run.settings.reverseAboveTenths, { costPpm }))
  const first = sentSince(k)
  const saved = await save(10_000)
  const body = await jsonOf(saved)
  const detail = await k.detail()
  c.ok(saved.status === 200 && same(body, { orders: 'differ' }) && same(first(), { web: [booksChanged(k, day)], job: [] }) && (await partsText(k, day)) === parts && detail.sent === 'differs'
    && detail.plan.orders.map(orderLine).join('\n') === moved.map(orderLine).join('\n') && (await kindsOf(k, day)) === 'changed,morning',
  `a settings save with a 1 % fee -> 200 orders differ: the one message is the plain notice and the parts are as sent; the run page's ladder row moves to 24.75: ${JSON.stringify(body)}`)

  const second = sentSince(k)
  const more = await save(20_000)
  const repeat = await jsonOf(more)
  c.ok(more.status === 200 && same(repeat, { orders: 'differ' }) && same(second(), NOTHING) && (await partsText(k, day)) === parts && (await kindsOf(k, day)) === 'changed,morning',
    `a second save the same day -> 200 orders differ and no second notice: ${JSON.stringify(repeat)}`)
  await settleEmpty(k, http, day, parts)
  await checkVoidDay(k, D(3), { shares: 10, cashCents: 168_000 }, 'reached')
}
