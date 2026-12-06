/**
 * The split calendar, the Infinite Buying half of the operator e2e (the candle half is e2e-split-calendar.ts): two runs on tickers of their own over the
 * trading days after the screenshot story, through the real HTTP app, the real 04:30 and calendar jobs (the calendar's list is a fake behind the real
 * reader) and the real split recorder, wired as main.ts wires it (the owner is told, then a skipped run gets its orders).
 *   IBSX  the calendar lists a 2-for-1 split on day 3 and the provider does not report it before 09:40: the first read of the empty table asks 180 days
 *         back and tells of the entry once; the 04:30 pass skips the day (one skipped row, the day hold, one message with the retry and held lines; the
 *         pre-market price is stored as the day's reference), the 05:00, 06:00 and 07:00 passes count the run failed and say nothing more; "Resend" is
 *         refused and a settle sends nothing; at 09:40 the provider reports the split, it is recorded and announced and the orders go out once (the
 *         split shown as assumed, the day hold gone); a second report sends nothing.
 *   IBSY  a 3-for-2 split on its day 3 that the provider never reports: the same morning; the owner enters the split by hand, which sends nothing by
 *         itself, and "Resend" sends the orders (the day hold gone).
 */
import { addDays, nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { parseUsd as usd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { renderSplitRecorded, runList } from '../packages/telegram/src/splits'
import type { getRepos } from '../apps/server/src/db/repos'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { P } from './e2e-ib-capture-kit'
import { makeIbKit, type IbKit } from './e2e-ib-kit'
import { advance, calendarDeps, entryOf, makeList, runsOn, type FakeList } from './e2e-split-calendar-kit'

type Day3 = [ISODate, ISODate, ISODate]
type Real = ReturnType<typeof getRepos>
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const days = (first: ISODate, n: number): ISODate[] => {
  const out = [first]
  while (out.length < n) out.push(nextTradingDay(out.at(-1)!))
  return out
}
/** A table of the fake provider: `first` is the day before the story's first day. */
const table = (first: ISODate, values: string[]): Record<string, string> => Object.fromEntries(days(first, values.length).map((d, n) => [d, values[n]!]))

export async function checkIbSplitCalendar(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], real: Real): Promise<void> {
  const list = makeList()
  const all = days(nextTradingDay(P(14)), 6)
  const first: Day3 = [all[0]!, all[1]!, all[2]!]
  const second: Day3 = [all[3]!, all[4]!, all[5]!]
  await providerReports(c, dayDeps, http, sent, real, list, first)
  await ownerEnters(c, dayDeps, http, sent, real, list, second)
}

/** Closes the runs of the stories before this one, so that the 04:30 job serves the run of this story alone. */
export async function closeOthers(k: IbKit): Promise<void> {
  for (const r of ((await k.get('/ib/runs')) as any[]).filter((x) => x.status !== 'closed')) {
    k.c.ok((await k.send('PATCH', `/ib/runs/${r.id}`, { status: 'closed' })).status === 200, `the earlier run #${r.id} is closed before this story`)
  }
}

/** One pass of the 04:30 job family at `hhmm`: its counts and the new messages about the ticker. */
async function pass(k: IbKit, day: ISODate, hhmm: string, last = false) {
  k.clock(day, hhmm)
  const before = k.texts().length
  const counts: any = await k.job(day, last)
  return { counts, msgs: k.texts().slice(before) }
}

const head = (name: string, ticker: string, date: ISODate): string => t('ib-orders-head', 'en', { name, ticker, date, cycle: 1 })
const dayRows = async (k: IbKit, day: ISODate): Promise<string[]> => (await k.log()).filter((e) => e.tradeDate === day).map((e) => e.kind).sort()

// ---- IBSX: the provider reports the split at 09:40 ------------------------------------------------------------------------------------
async function providerReports(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], real: Real, list: FakeList, [d1, d2, d3]: Day3): Promise<void> {
  const name = 'E2E IB calendar'
  const splits: Record<string, { numerator: number; denominator: number }> = {}
  const k = makeIbKit(c, dayDeps, http, sent, {
    ticker: 'IBSX', name, afterSplit: true, splits,
    closes: table(prevTradingDay(d1), ['10.00', '10.00', '9.90', '4.95']),
    pre: { [d1]: '10.20', [d2]: '9.95', [d3]: '4.98' },
  })
  k.install()
  try {
    const { repos } = http
    const calendar = calendarDeps(real, list)
    k.clock(d1, '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name, ticker: 'IBSX', poolCents: 200_000, splits: 20, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, 'POST /api/ib/runs IBSX (20 splits, pool 2000.00, cost 0) -> 201')
    k.state.id = ((await jsonOf(created)) as { id: number }).id
    const id = k.state.id

    // ---- 1. the first read: the table is empty, so the list is asked from 180 days back; one entry of a tracked ticker, one old row of another
    list.rows = [{ symbol: 'IBSX', effectiveOn: d3, ratio: '2 : 1' }, { symbol: 'OLDX', effectiveOn: addDays(d1, -100), ratio: '1 : 8' }]
    c.ok(await real.splitCalendarRepo.isEmpty(), 'the split calendar table is empty before the first read')
    const r1 = await k.calendar(d1, calendar)
    c.ok(typeof r1 === 'object' && r1.rows === 2 && r1.announced === 1 && list.asked.length === 1 && list.asked[0] === addDays(d1, -180), `the first read asks the list from 180 days back (${addDays(d1, -180)}), stores 2 rows and tells of 1: ${JSON.stringify(r1)} ${list.asked}`)
    const entry = (await repos.splitCalendarRepo.listForTicker('IBSX'))[0]!
    c.ok(entry.effectiveOn === d3 && entry.numerator === 2 && entry.denominator === 1 && entry.ratioText === '2 : 1' && entry.source === 'nasdaq' && entry.missed === 0 && entry.announcedAt !== null, `IBSX's entry is stored: 2-for-1 on ${d3}, announced`)
    const old = (await repos.splitCalendarRepo.listForTicker('OLDX'))[0]
    c.ok(old?.announcedAt === null && old.effectiveOn === addDays(d1, -100), 'a row of a ticker nobody tracks is stored and not told')
    const text = advance('IBSX', 2, 1, d3, runsOn(runList([{ id, name }])))
    c.ok(same(k.texts(), [text]), `one advance notice, naming the run: ${JSON.stringify(k.texts())}`)

    // ---- 2. day 1 and day 2: ordinary mornings; a later read tells nothing again
    const day1 = await pass(k, d1, '04:30')
    c.ok(day1.counts.sent === 1 && day1.msgs.length === 1 && day1.msgs[0]!.includes(head(name, 'IBSX', d1)), `the job sent the first buy of ${d1}`)
    k.clock(d1, '10:00')
    await k.book('buy', 98, '10.00', d1)
    const r2 = await k.calendar(d2, calendar)
    c.ok(typeof r2 === 'object' && r2.announced === 0 && list.asked.at(-1) === addDays(d2, -14) && k.texts().length === 2 && (await repos.splitCalendarRepo.listForTicker('IBSX'))[0]!.missed === 0,
      'the next read asks 14 days back, tells nothing again and counts no miss')
    const day2 = await pass(k, d2, '04:30')
    c.ok(day2.counts.sent === 1 && day2.msgs.length === 1 && (await k.detail()).plan.blocked === null, `${d2}: the entry is dated later, so the orders go out as always`)
    await k.evening(d2) // the close of day 2 is stored: its orders are an assumed day on the morning after

    // ---- 3. the split morning: the 04:30 pass skips the day with one message; the 05:00 and 06:00 passes find it written; the pre-market price is stored
    await k.calendar(d3, calendar)
    const texts0 = k.texts().length
    const skipX = [t('ib-skipped-split-expected', 'en', { name, ticker: 'IBSX', date: d3, ratio: t('ib-expected-ratio', 'en', { num: 2, den: 1 }) }), t('ib-skipped-retry', 'en', { until: '15:00' }), t('ib-skipped-held', 'en')].join(' ')
    const early = [await pass(k, d3, '04:30'), await pass(k, d3, '05:00'), await pass(k, d3, '06:00')]
    c.ok(same(early[0]!.counts, { sent: 0, paused: 0, skipped: 1, failed: 0 }) && same(early[0]!.msgs, [skipX]) && early.slice(1).every((p) => same(p.counts, { sent: 0, paused: 0, skipped: 0, failed: 1 }) && p.msgs.length === 0) && k.texts().length === texts0 + 1,
      `the 04:30 pass skips the day with one message, the 05:00 and 06:00 passes count the run failed: ${JSON.stringify(early.map((p) => p.counts))}`)
    const ref = await repos.ibRefPriceRepo.get('IBSX', d3)
    c.ok(ref !== null && ref.price === usd('4.98') && ref.source === 'premarket', `the pre-market price is the day's reference: ${ref?.price} ${ref?.source}`)
    k.clock(d3, '07:00')
    const blocked = (await k.detail()).plan
    c.ok(blocked.blocked === 'split-expected' && blocked.orders.length === 0 && blocked.expectedSplit?.entryId === entry.id && blocked.expectedSplit.effectiveOn === d3
      && blocked.expectedSplit.numerator === 2 && blocked.expectedSplit.denominator === 1 && blocked.expectedSplit.ratioText === '2 : 1', `the run page's plan is blocked: split-expected, no orders: ${JSON.stringify(blocked.expectedSplit)}`)
    c.ok(same(await dayRows(k, d3), ['skipped']) && (await repos.ibHoldRepo.listForRun(id)).length === 1, 'one skipped row and one hold are written for the morning')

    // ---- 4. 07:00: the skip stands, nothing more is sent
    const last = await pass(k, d3, '07:00', true)
    c.ok(same(last.counts, { sent: 0, paused: 0, skipped: 0, failed: 1 }) && last.msgs.length === 0, `the 07:00 pass counts the run failed and sends nothing: ${JSON.stringify(last.msgs)}`)
    c.ok(same(await dayRows(k, d3), ['skipped']) && (await repos.ibHoldRepo.listForRun(id)).length === 1 && (await k.detail()).run.status === 'active', 'one skipped row and its day hold, the run is still active')
    const again = await pass(k, d3, '07:00', true)
    c.ok(again.msgs.length === 0 && same(await dayRows(k, d3), ['skipped']), 'a second 07:00 pass adds neither a row nor a message')

    // ---- 5. "Resend" is refused and a settle sends nothing while the run is blocked
    k.clock(d3, '10:00')
    const resend = await k.send('POST', `/ib/runs/${id}/resend`)
    c.ok(resend.status === 409 && (await jsonOf(resend)).error === 'ib-nothing-to-send' && k.texts().length === texts0 + 1, 'POST /resend -> 409 ib-nothing-to-send, and nothing is sent')
    const settle = await k.send('POST', `/ib/runs/${id}/assumed`, { through: d2 })
    const settled = await jsonOf(settle)
    c.ok(settle.status === 200 && settled.days.length === 1 && settled.days[0].date === d2 && settled.resent === false && k.texts().length === texts0 + 1 && (await k.detail()).plan.blocked === 'split-expected',
      `"Filled as assumed" for ${d2} -> 200 with resent false: nothing is sent and the run stays blocked: ${JSON.stringify(settled)}`)

    // ---- 6. 09:40: the provider reports the split: recorded and announced, then the orders go out once
    k.clock(d3, '09:40')
    splits[d3] = { numerator: 2, denominator: 1 }
    const before = k.texts().length
    const recorded = await k.recordReported(d3)
    const msgs = k.texts().slice(before)
    const notice = renderSplitRecorded({ ticker: 'IBSX', effectiveOn: d3, numerator: 2, denominator: 1, replacedOwner: false, ib: [{ id, name }], ibAnswered: [], ibMismatch: [], other: [], nearOwnerSplit: null }, 'en')
    c.ok(recorded.recorded === 1 && recorded.pending === 0 && same((await repos.priceSplitRepo.listForTicker('IBSX')).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`), [`${d3} 2:1 provider`]), `the report is recorded as the provider's 2:1 split of ${d3}`)
    c.ok(msgs.length === 2 && msgs[0] === notice && msgs[1]!.includes(head(name, 'IBSX', d3)), `the owner is told of the split, then the orders follow, once: ${msgs.length} messages`)
    c.ok(msgs[1]!.includes(t('ib-assumed-split-how', 'en')) && JSON.stringify((k.extras.at(-1)!.extra as any).reply_markup.inline_keyboard).includes(`ib:s:${id}:${d3}`), 'the orders show the split as assumed, with its button')
    c.ok(same(await dayRows(k, d3), ['resend', 'skipped']) && (await repos.ibHoldRepo.listForRun(id)).length === 0, 'the day has its skipped row and one resend row, and the day hold is gone')
    const live = await k.detail()
    c.ok(live.plan.blocked === null && live.plan.provisional === false && live.plan.ref.source === 'premarket' && live.plan.orders.length > 0 && live.plan.expectedSplit === null && live.sent === 'same',
      'the run page: not blocked, final (the pre-market reference), orders as sent')
    const second = await k.recordReported(d3)
    c.ok(second.recorded === 0 && k.texts().length === before + 2 && same(await dayRows(k, d3), ['resend', 'skipped']), 'a second report records nothing and sends nothing')
    k.clock(d3, '10:30')
    const board = await jsonOf(await c.req('GET', '/split-calendar', undefined, c.token))
    c.ok(entryOf(board, 'IBSX', d3)?.state === 'recorded', 'GET /api/split-calendar: the entry is recorded')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'closed' })).status === 200, 'the run of IBSX is closed')
  } finally {
    k.restore()
  }
}

// ---- IBSY: the owner enters the split --------------------------------------------------------------------------------------------------
async function ownerEnters(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], real: Real, list: FakeList, [d1, d2, d3]: Day3): Promise<void> {
  const name = 'E2E IB by hand'
  const k = makeIbKit(c, dayDeps, http, sent, {
    ticker: 'IBSY', name, splits: {},
    closes: table(prevTradingDay(d1), ['10.00', '10.00', '9.90', '6.60']),
    pre: { [d1]: '10.20', [d2]: '9.95', [d3]: '6.62' },
  })
  k.install()
  try {
    const { repos } = http
    k.clock(d1, '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name, ticker: 'IBSY', poolCents: 200_000, splits: 20, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, 'POST /api/ib/runs IBSY -> 201')
    k.state.id = ((await jsonOf(created)) as { id: number }).id
    const id = k.state.id
    const calendar = calendarDeps(real, list)

    list.rows = [...list.rows, { symbol: 'IBSY', effectiveOn: d3, ratio: '3 : 2' }]
    const r1 = await k.calendar(d1, calendar)
    c.ok(typeof r1 === 'object' && r1.announced === 1 && list.asked.at(-1) === addDays(d1, -14), 'the read of the first day tells of the new entry only, from 14 days back')
    c.ok(same(k.texts(), [advance('IBSY', 3, 2, d3, runsOn(runList([{ id, name }])))]), `one advance notice: ${JSON.stringify(k.texts())}`)
    c.ok((await pass(k, d1, '04:30')).counts.sent === 1, `the job sent the first buy of ${d1}`)
    k.clock(d1, '10:00')
    await k.book('buy', 98, '10.00', d1)
    await k.calendar(d2, calendar)
    c.ok((await pass(k, d2, '04:30')).counts.sent === 1, `${d2}: the orders go out as always`)

    await k.calendar(d3, calendar)
    const early = await pass(k, d3, '04:30')
    const last = await pass(k, d3, '07:00', true)
    const skipText = t('ib-skipped-split-expected', 'en', { name, ticker: 'IBSY', date: d3, ratio: t('ib-expected-ratio', 'en', { num: 3, den: 2 }) })
    c.ok(same(early.counts, { sent: 0, paused: 0, skipped: 1, failed: 0 }) && early.msgs.length === 1 && early.msgs[0]!.startsWith(skipText) && same(last.counts, { sent: 0, paused: 0, skipped: 0, failed: 1 }) && last.msgs.length === 0,
      `the split morning: the skipped day at 04:30, nothing more at 07:00: ${JSON.stringify(early.msgs)}`)
    k.clock(d3, '10:00')
    const texts0 = k.texts().length
    const refused = await k.send('POST', `/ib/runs/${id}/resend`)
    c.ok(refused.status === 409 && (await jsonOf(refused)).error === 'ib-nothing-to-send' && (await k.detail()).plan.blocked === 'split-expected', 'POST /resend -> 409 ib-nothing-to-send while the run is blocked')

    // the owner enters the split: the run is unblocked, and nothing is sent by itself
    const entered = await k.send('POST', `/ib/runs/${id}/splits`, { effectiveOn: d3, ratioNum: 3, ratioDen: 2 })
    const body = await jsonOf(entered)
    c.ok(entered.status === 201 && body.applied === true && same((await repos.priceSplitRepo.listForTicker('IBSY')).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`), [`${d3} 3:2 owner`]), `POST /splits 3:2 effective ${d3} -> 201: recorded as the owner's`)
    const open = await k.detail()
    c.ok(open.plan.blocked === null && open.plan.expectedSplit === null && open.plan.provisional === false && open.plan.orders.length > 0 && open.sent === 'none' && open.plan.assumedSplits.length === 0,
      'the run page: not blocked, the orders shown, and not sent')
    c.ok(k.texts().length === texts0 && same(await dayRows(k, d3), ['skipped']), 'the split entered by hand sends nothing by itself and writes no row')
    c.ok(entryOf(await jsonOf(await c.req('GET', '/split-calendar', undefined, c.token)), 'IBSY', d3)?.state === 'owner', 'GET /api/split-calendar: the entry is answered by the owner')

    // "Resend" sends the orders
    const resend = await k.send('POST', `/ib/runs/${id}/resend`)
    const sentNow = await jsonOf(resend)
    const orders = k.httpSent.filter((x) => x.includes('IBSY'))
    c.ok(resend.status === 200 && sentNow.sent === true && orders.length === 1 && orders[0]!.includes(head(name, 'IBSY', d3)), `POST /resend -> 200: the orders go out once, to the chat the web is told to send to: ${JSON.stringify(sentNow)}`)
    c.ok(same(await dayRows(k, d3), ['resend', 'skipped']) && (await k.detail()).sent === 'same' && (await repos.ibHoldRepo.listForRun(id)).length === 0, 'the day has its skipped row and one resend row, the orders stand as sent and the day hold is gone')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'closed' })).status === 200, 'the run of IBSY is closed')
  } finally {
    k.restore()
  }
}
