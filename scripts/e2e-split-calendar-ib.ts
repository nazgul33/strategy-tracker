/**
 * The split calendar, the Infinite Buying half of the operator e2e (the candle half is e2e-split-calendar.ts): three runs on tickers of their own over the
 * trading days after the screenshot story, through the real HTTP app, the real 04:30 and calendar jobs (the calendar's list is a fake behind the real
 * reader) and the real split recorder, wired as main.ts wires it (the owner is told, then a skipped run gets its orders).
 *   IBSX  the calendar lists a 2-for-1 split on day 3 and the provider does not report it before 09:40: the first read of the empty table asks 180 days
 *         back and tells of the entry once; the 04:30 pass pauses the run and asks for the split (the pre-market price is stored as the day's
 *         reference), the later passes say nothing more; "Resend" is refused, a settle sends nothing and Resume is refused; at 09:40 the provider
 *         reports the split, it is recorded and the owner is told to check the count; Resume sends the day's orders once (the split shown as
 *         assumed); a second report sends nothing.
 *   IBSY  a 3-for-2 split on its day 3 that the provider never reports: the same morning; the owner enters the split by hand after a refused
 *         "Resend", and the entry itself answers it and sends the orders.
 *   IBSZ  (e2e-split-calendar-ibsz.ts) entries that go away: a 2-for-1 the list drops on day 2 and a 3-for-2 on day 3 that the owner dismisses.
 *         Each paused the run, which is told that the split is gone and gets its orders when he resumes.
 */
import { addDays, nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { parseUsd as usd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { renderSplitRecorded, runList } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { P } from './e2e-ib-capture-kit'
import { makeIbKit } from './e2e-ib-kit'
import { closeOthers, dayRows, days, duePause, head, pass, pausedLine, pauseHead, read, same, table, type Day3, type Real } from './e2e-split-calendar-ib-kit'
import { ibsz } from './e2e-split-calendar-ibsz'
import { advance, calendarDeps, entryOf, makeList, runsPaused, type FakeList } from './e2e-split-calendar-kit'

export { closeOthers }

export async function checkIbSplitCalendar(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], real: Real): Promise<void> {
  const list = makeList()
  const all = days(nextTradingDay(P(14)), 9)
  const first: Day3 = [all[0]!, all[1]!, all[2]!]
  const second: Day3 = [all[3]!, all[4]!, all[5]!]
  const third: Day3 = [all[6]!, all[7]!, all[8]!]
  await providerReports(c, dayDeps, http, sent, real, list, first)
  await ownerEnters(c, dayDeps, http, sent, real, list, second)
  await ibsz(c, dayDeps, http, sent, real, list, third)
}

// ---- IBSX: the provider reports the split at 09:40 ------------------------------------------------------------------------------------
async function providerReports(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], real: Real, list: FakeList, [d1, d2, d3]: Day3): Promise<void> {
  const name = 'E2E IB calendar'
  const splits: Record<string, { numerator: number; denominator: number }> = {}
  const k = makeIbKit(c, dayDeps, http, sent, {
    ticker: 'IBSX', name, splits,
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
    const text = advance('IBSX', 2, 1, d3, runsPaused(runList([{ id, name }]), d3))
    c.ok(same(k.texts(), [text]), `one advance notice, naming the run: ${JSON.stringify(k.texts())}`)

    // ---- 2. day 1 and day 2: ordinary mornings; a later read tells nothing again
    const day1 = await pass(k, d1, '04:30')
    c.ok(day1.counts.sent === 1 && day1.msgs.length === 1 && day1.msgs[0]!.includes(head(name, 'IBSX', d1)), `the job sent the first buy of ${d1}`)
    k.clock(d1, '10:00')
    await k.book('buy', 98, '10.00', d1)
    const r2 = await k.calendar(d2, calendar)
    c.ok(typeof r2 === 'object' && r2.announced === 0 && list.asked.at(-1) === addDays(d1, -14) && k.texts().length === 2 && (await repos.splitCalendarRepo.listForTicker('IBSX'))[0]!.missed === 0,
      'the next read asks 14 days before the last complete read (d1), tells nothing again and counts no miss')
    const day2 = await pass(k, d2, '04:30')
    c.ok(day2.counts.sent === 1 && day2.msgs.length === 1 && (await k.detail()).plan.blocked === null, `${d2}: the entry is dated later, so the orders go out as always`)
    await k.evening(d2) // the close of day 2 is stored: its orders are an assumed day on the morning after

    // ---- 3. the split morning: the 04:15 read pauses the run and asks for the split; the passes send nothing for it
    const morning = await read(k, d3, calendar)
    c.ok(same(morning.msgs, [duePause(id, name, 'IBSX', d3, 2, 1)]), `the 04:15 read of the split's day pauses the run and asks for the split: ${JSON.stringify(morning.msgs)}`)
    const early = [await pass(k, d3, '04:30'), await pass(k, d3, '05:00'), await pass(k, d3, '06:00')]
    const texts0 = k.texts().length - 1
    c.ok(early.every((p) => same(p.counts, { sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })) && same(early[0]!.msgs, [pausedLine(name, 'IBSX')]) && early.slice(1).every((p) => p.msgs.length === 0),
      `the passes count the run paused; the 04:30 pass says once that a day waits to be settled: ${JSON.stringify(early.map((p) => p.msgs))}`)
    const ref = await repos.ibRefPriceRepo.get('IBSX', d3)
    c.ok(ref !== null && ref.price === usd('4.98') && ref.source === 'premarket', `the pre-market price is the day's reference: ${ref?.price} ${ref?.source}`)
    k.clock(d3, '07:00')
    const blocked = await k.detail()
    c.ok(blocked.run.status === 'paused' && blocked.run.pauseCause === 'split' && blocked.plan.blocked === 'paused' && blocked.plan.orders.length === 0
      && blocked.splitHold?.effectiveOn === d3 && blocked.splitHold.found === 'due' && blocked.splitHold.numerator === 2 && blocked.splitHold.denominator === 1,
    `the run page: paused for the split of the calendar's entry, no orders: ${JSON.stringify(blocked.splitHold)}`)
    const held = await repos.ibHoldRepo.listForRun(id)
    c.ok(same(await dayRows(k, d3), ['paused']) && held.length === 1 && held[0]!.toDate === null, 'one paused row and one open hold are written for the morning')

    // ---- 4. 07:00: the pause stands, nothing more is sent
    const last = await pass(k, d3, '07:00', true)
    c.ok(last.counts === 'idle' && last.msgs.length === 0 && same(await dayRows(k, d3), ['paused']), `the 07:00 pass has nothing left to do for the paused run: it is idle and sends nothing, and the day keeps its one paused row: ${JSON.stringify(last.msgs)}`)

    // ---- 5. "Resend" and Resume are refused, and a settle sends nothing, while the split is not answered
    k.clock(d3, '10:00')
    const resend = await k.send('POST', `/ib/runs/${id}/resend`)
    c.ok(resend.status === 409 && (await jsonOf(resend)).error === 'ib-nothing-to-send' && k.texts().length === texts0 + 1, 'POST /resend -> 409 ib-nothing-to-send, and nothing is sent')
    const early409 = await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })
    c.ok(early409.status === 409 && (await jsonOf(early409)).error === 'split-unanswered', 'Resume -> 409 split-unanswered while the split is neither recorded nor answered')
    const settle = await k.send('POST', `/ib/runs/${id}/assumed`, { through: d2 })
    const settled = await jsonOf(settle)
    c.ok(settle.status === 200 && settled.days.length === 1 && settled.days[0].date === d2 && settled.orders === null && k.texts().length === texts0 + 1 && (await k.detail()).plan.blocked === 'paused',
      `"Filled as assumed" for ${d2} -> 200 with orders null: nothing is sent and the run stays paused: ${JSON.stringify(settled)}`)

    // ---- 6. 09:40: the provider reports the split: recorded and announced, and the owner is told to check the count; Resume sends the orders
    k.clock(d3, '09:40')
    splits[d3] = { numerator: 2, denominator: 1 }
    const before = k.texts().length
    const recorded = await k.recordReported(d3)
    const msgs = k.texts().slice(before)
    const notice = renderSplitRecorded({ ticker: 'IBSX', effectiveOn: d3, numerator: 2, denominator: 1, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], paused: [{ id, name }], answerDiffers: [], nearOwnerSplit: null }, 'en')
    c.ok(recorded.recorded === 1 && recorded.pending === 0 && same((await repos.priceSplitRepo.listForTicker('IBSX')).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`), [`${d3} 2:1 provider`]), `the report is recorded as the provider's 2:1 split of ${d3}`)
    const now = [pauseHead(id, name, 'IBSX', d3, 2, 1), t('split-pause-now-recorded', 'en', { ticker: 'IBSX' })].join('\n')
    c.ok(same(msgs, [now, notice]), `the owner is told to check the count, then of the record; no orders go out: ${JSON.stringify(msgs)}`)
    const resumed = await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })
    const orders = k.texts().slice(before + 2)
    c.ok(resumed.status === 200 && same((await jsonOf(resumed)).today, { kind: 'sent', same: false }) && orders.length === 1 && orders[0]!.includes(head(name, 'IBSX', d3)), `PATCH status active -> 200: the orders of ${d3} are sent once`)
    c.ok(orders[0]!.includes(t('ib-assumed-split-how', 'en')) && JSON.stringify((k.extras.at(-1)!.extra as any).reply_markup.inline_keyboard).includes(`ib:s:${id}:${d3}`), 'the orders show the split as assumed, with its button')
    c.ok(same(await dayRows(k, d3), ['morning', 'paused']) && same((await repos.ibHoldRepo.listForRun(id)).map((h) => h.toDate === null), [false]), 'the day has its paused row and one morning row, and its one hold is closed')
    const live = await k.detail()
    c.ok(live.plan.blocked === null && live.plan.provisional === false && live.plan.ref.source === 'premarket' && live.plan.orders.length > 0 && live.splitHold === null && live.sent === 'same',
      'the run page: not blocked, final (the pre-market reference), orders as sent')
    const second = await k.recordReported(d3)
    c.ok(second.recorded === 0 && k.texts().length === before + 3 && same(await dayRows(k, d3), ['morning', 'paused']), 'a second report records nothing and sends nothing')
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
    c.ok(typeof r1 === 'object' && r1.announced === 1 && list.asked.at(-1) === '2027-02-03', 'the read of the first day tells of the new entry only, from 14 days before the last complete read')
    c.ok(same(k.texts(), [advance('IBSY', 3, 2, d3, runsPaused(runList([{ id, name }]), d3))]), `one advance notice: ${JSON.stringify(k.texts())}`)
    c.ok((await pass(k, d1, '04:30')).counts.sent === 1, `the job sent the first buy of ${d1}`)
    k.clock(d1, '10:00')
    await k.book('buy', 98, '10.00', d1)
    await k.calendar(d2, calendar)
    c.ok((await pass(k, d2, '04:30')).counts.sent === 1, `${d2}: the orders go out as always`)

    const morning = await read(k, d3, calendar)
    const early = await pass(k, d3, '04:30')
    const last = await pass(k, d3, '07:00', true)
    c.ok(same(morning.msgs, [duePause(id, name, 'IBSY', d3, 3, 2)]) && same(early.counts, { sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 }) && same(early.msgs, [pausedLine(name, 'IBSY')]) && last.counts === 'idle' && last.msgs.length === 0,
      `the split morning: the 04:15 read pauses the run and asks, the passes send no orders: ${JSON.stringify(morning.msgs)}`)
    k.clock(d3, '10:00')
    const texts0 = k.texts().length
    const refused = await k.send('POST', `/ib/runs/${id}/resend`)
    c.ok(refused.status === 409 && (await jsonOf(refused)).error === 'ib-nothing-to-send' && (await k.detail()).plan.blocked === 'paused', 'POST /resend -> 409 ib-nothing-to-send while the run is paused')

    // the owner enters the split: that answers it, the run is active again, and its orders go out at once
    const entered = await k.send('POST', `/ib/runs/${id}/splits`, { effectiveOn: d3, ratioNum: 3, ratioDen: 2 })
    const body = await jsonOf(entered)
    c.ok(entered.status === 201 && body.applied === true && same((await repos.priceSplitRepo.listForTicker('IBSY')).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`), [`${d3} 3:2 owner`]), `POST /splits 3:2 effective ${d3} -> 201: recorded as the owner's`)
    const open = await k.detail()
    c.ok(open.run.status === 'active' && open.splitHold === null && open.plan.blocked === null && open.plan.expectedSplit === null && open.plan.provisional === false && open.plan.orders.length > 0 && open.sent === 'same' && open.plan.assumedSplits.length === 0,
      'the run page: not blocked, the orders shown, and sent')
    const orders = k.texts().slice(texts0)
    c.ok(orders.length === 1 && orders[0]!.includes(head(name, 'IBSY', d3)) && same(await dayRows(k, d3), ['morning', 'paused']) && same((await repos.ibHoldRepo.listForRun(id)).map((h) => h.toDate === null), [false]),
      'the split entered by hand sends the orders once at once: one orders message, a morning row after the paused one, and its one hold is closed')
    c.ok(entryOf(await jsonOf(await c.req('GET', '/split-calendar', undefined, c.token)), 'IBSY', d3)?.state === 'owner', 'GET /api/split-calendar: the entry is answered by the owner')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'closed' })).status === 200, 'the run of IBSY is closed')
  } finally {
    k.restore()
  }
}
