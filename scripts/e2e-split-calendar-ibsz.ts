/**
 * The split calendar, Infinite Buying half, IBSZ: a run paused for an entry that then goes away. The calendar lists a 2-for-1 on day 2 and drops it:
 * the 04:15 read counts a miss (the entry is still open, so it pauses the run), the 12:15 read counts the second (the entry is gone) and tells the
 * owner that the split he was asked about is gone; Resume sends the day's orders. A 3-for-2 the list shows on day 3 pauses the run that morning
 * too, and after the owner's dismissal at 10:00 his Resume sends the orders once.
 */
import { addDays, prevTradingDay } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { runList } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { makeIbKit } from './e2e-ib-kit'
import { closeOthers, dayRows, duePause, gonePause, head, pass, read, same, table, type Day3, type Real } from './e2e-split-calendar-ib-kit'
import { advance, calendarDeps, goneText, runsPaused, type FakeList } from './e2e-split-calendar-kit'

export async function ibsz(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], real: Real, list: FakeList, [z1, z2, z3]: Day3): Promise<void> {
  const name = 'E2E IB gone'
  const k = makeIbKit(c, dayDeps, http, sent, {
    ticker: 'IBSZ', name, splits: {},
    closes: table(prevTradingDay(z1), ['10.00', '10.00', '9.90', '9.80']),
    pre: { [z1]: '10.20', [z2]: '9.95', [z3]: '9.85' },
  })
  k.install()
  try {
    const { repos } = http
    const calendar = calendarDeps(real, list)
    k.clock(z1, '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name, ticker: 'IBSZ', poolCents: 200_000, splits: 20, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, 'POST /api/ib/runs IBSZ -> 201')
    k.state.id = ((await jsonOf(created)) as { id: number }).id
    const id = k.state.id
    const runs = runList([{ id, name }])
    const openHolds = async () => (await repos.ibHoldRepo.listForRun(id)).filter((h) => h.toDate === null).length
    const final = (text: string): boolean => !/provisional/i.test(text)
    const entryOf = async (day: string) => (await repos.splitCalendarRepo.listForTicker('IBSZ')).find((e) => e.effectiveOn === day)!
    // ---- 1. day 1: the read tells of the entry, the first buy goes out and is booked
    list.rows = [...list.rows, { symbol: 'IBSZ', effectiveOn: z2, ratio: '2 : 1' }]
    const r1 = await k.calendar(z1, calendar)
    c.ok(typeof r1 === 'object' && r1.announced === 1 && same(k.texts(), [advance('IBSZ', 2, 1, z2, runsPaused(runs, z2))]), `the read of ${z1} tells of IBSZ's 2-for-1 on ${z2} once: ${JSON.stringify(k.texts())}`)
    const day1 = await pass(k, z1, '04:30')
    c.ok(day1.counts.sent === 1 && day1.msgs.length === 1 && day1.msgs[0]!.includes(head(name, 'IBSZ', z1)), `the job sent the first buy of ${z1}`)
    k.clock(z1, '10:00')
    await k.book('buy', 98, '10.00', z1)
    await k.evening(z1)

    // ---- 2. day 2: the list drops the entry, so the 04:15 read counts one miss; it is still open and due, so the run is paused and asked
    list.rows = list.rows.filter((r) => r.symbol !== 'IBSZ')
    const r2 = await read(k, z2, calendar)
    const miss = await entryOf(z2)
    c.ok(typeof r2.result === 'object' && r2.result.announced === 0 && miss.missed === 1 && miss.dismissedAt === null && same(r2.msgs, [duePause(id, name, 'IBSZ', z2, 2, 1)]),
      `the 04:15 read of day 2 counts one miss: the entry is still open, and the run is paused for it: ${JSON.stringify(r2.msgs)}`)
    const skip = await pass(k, z2, '04:30')
    const retry = await pass(k, z2, '05:00')
    c.ok(same(skip.counts, { sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 }) && skip.msgs.length === 0 && same(retry.counts, { sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 }) && retry.msgs.length === 0,
      `the 04:30 and 05:00 passes count the run paused and send nothing: ${JSON.stringify([skip.msgs, retry.msgs])}`)
    c.ok(same(await dayRows(k, z2), ['paused']) && (await openHolds()) === 1, 'one paused row and one open hold')

    // ---- 3. 12:15: the second miss makes the entry gone; the owner is told, and Resume sends the orders
    const r3 = await read(k, z2, calendar, '12:15')
    c.ok(typeof r3.result === 'object' && (await entryOf(z2)).missed === 2, 'the 12:15 read counts the second miss: the entry is gone')
    c.ok(same(r3.msgs, [gonePause(id, name, 'IBSZ'), goneText('IBSZ', z2)]) && (await k.detail()).run.status === 'paused', `the owner is told that the split he was asked about is gone, and that the entry left the list: ${JSON.stringify(r3.msgs)}`)
    const texts0 = k.texts().length
    const resumed = await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })
    const orders = k.texts().slice(texts0)
    c.ok(resumed.status === 200 && same((await jsonOf(resumed)).today, { kind: 'sent', same: false }) && orders.length === 1 && orders[0]!.includes(head(name, 'IBSZ', z2)), `PATCH status active -> 200: the orders of ${z2} are sent`)
    c.ok(k.normalLines(z2, true).every((line) => orders[0]!.includes(line)) && final(orders[0]!), "the orders message holds the day's rows and is final (the pre-market price)")
    const page2 = await k.detail()
    c.ok(same(await dayRows(k, z2), ['morning', 'paused']) && (await openHolds()) === 0 && page2.sent === 'same' && page2.plan.provisional === false, 'the day has its paused row and one morning row, no open hold; the run page says the orders are sent and final')

    // ---- 4. the 20:15 read of day 2 lists a new entry: it is told, and nothing else is sent or written
    await k.evening(z2)
    await k.settle(z2) // nothing filled on day 2: the orders of day 3 are not on assumed fills
    list.rows = [...list.rows, { symbol: 'IBSZ', effectiveOn: z3, ratio: '3 : 2' }]
    const texts1 = k.texts().length
    const rows1 = (await k.log()).length
    const r4 = await k.calendar(z2, calendar, '20:15')
    c.ok(typeof r4 === 'object' && r4.announced === 1 && same(k.texts().slice(texts1), [advance('IBSZ', 3, 2, z3, runsPaused(runs, z3))]) && (await k.log()).length === rows1,
      'the 20:15 read sends no orders and writes no row: its one message is the advance notice of the 3-for-2 on day 3')

    // ---- 5. day 3: the entry is listed, the 04:15 read pauses the run; after the owner's dismissal Resume sends the orders once
    const r5 = await read(k, z3, calendar)
    // Within three trading days of the 2-for-1 that went away, so the app takes it for the same split with another ratio.
    const amended = [t('split-pause-head-amended', 'en', { ticker: 'IBSZ', day: z3, ratio: t('split-pause-ratio', 'en', { num: 3, den: 2 }), was: t('split-pause-ratio', 'en', { num: 2, den: 1 }), id, name }), t('split-pause-ib-enter', 'en')].join('\n')
    c.ok(typeof r5.result === 'object' && r5.result.announced === 0 && list.asked.at(-1) === addDays(z2, -14) && (await entryOf(z3)).missed === 0 && same(r5.msgs, [amended]),
      'the 04:15 read of day 3 sees the entry, tells of it no second time and pauses the run for it')
    const skip3 = await pass(k, z3, '04:30')
    c.ok(same(skip3.counts, { sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 }) && skip3.msgs.length === 0 && same(await dayRows(k, z3), ['paused']) && (await openHolds()) === 1,
      `the 04:30 pass of day 3 counts the run paused: one paused row, one open hold: ${JSON.stringify(skip3.msgs)}`)
    k.clock(z3, '10:00')
    const texts2 = k.texts().length
    const web0 = k.httpSent.length
    const entry = await entryOf(z3)
    const dismissed = await k.send('POST', `/split-calendar/${entry.id}/decision`, { action: 'dismiss' })
    const web = k.httpSent.slice(web0)
    c.ok(dismissed.status === 200 && same(await jsonOf(dismissed), { ok: true }) && same(web, [gonePause(id, name, 'IBSZ')]) && k.texts().length === texts2,
      `POST /split-calendar/:id/decision dismiss -> 200 { ok: true }: exactly one message, that the split is gone: ${JSON.stringify(web)}`)
    const resumed3 = await k.send('PATCH', `/ib/runs/${id}`, { status: 'active' })
    const orders3 = k.texts().slice(texts2)
    c.ok(resumed3.status === 200 && same((await jsonOf(resumed3)).today, { kind: 'sent', same: false }) && orders3.length === 1 && orders3[0]!.includes(head(name, 'IBSZ', z3)), `PATCH status active -> 200: the orders of ${z3} are sent once`)
    c.ok(k.normalLines(z3, true).every((line) => orders3[0]!.includes(line)) && final(orders3[0]!), "the orders message holds the day's rows and is final (the pre-market price)")
    const page3 = await k.detail()
    c.ok(same(await dayRows(k, z3), ['morning', 'paused']) && (await openHolds()) === 0 && page3.sent === 'same' && page3.plan.provisional === false, 'the day has its paused row and one morning row, no open hold, the orders stand as sent and final')
    const again = await k.send('POST', `/split-calendar/${entry.id}/decision`, { action: 'dismiss' })
    c.ok(again.status === 409 && (await jsonOf(again)).error === 'not-open' && k.httpSent.length === web0 + 1 && k.texts().length === texts2 + 1, 'a second dismissal -> 409 not-open and nothing is sent, by the route or by the job')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'closed' })).status === 200, 'the run of IBSZ is closed')
  } finally {
    k.restore()
  }
}
