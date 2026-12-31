/**
 * The split calendar, Infinite Buying half, IBSZ: a run whose morning was skipped for an entry that then goes away. The calendar lists a 2-for-1 on
 * day 2 and drops it: the 04:15 read counts a miss (the entry is still open, so the 04:30 pass skips the day and holds it), the 12:15 read counts
 * the second (the entry is gone) and sends the orders before it tells the owner that the entry is gone; a later read of the evening sends nothing.
 * A 3-for-2 the list shows on day 3 skips that morning too, and the owner's dismissal at 10:00 sends the orders once.
 */
import { addDays, prevTradingDay } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { runList } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { makeIbKit } from './e2e-ib-kit'
import { closeOthers, dayRows, head, pass, same, table, type Day3, type Real } from './e2e-split-calendar-ib-kit'
import { advance, calendarDeps, goneText, runsOn, type FakeList } from './e2e-split-calendar-kit'

export async function ibsz(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[], real: Real, list: FakeList, [z1, z2, z3]: Day3): Promise<void> {
  const name = 'E2E IB gone'
  const k = makeIbKit(c, dayDeps, http, sent, {
    ticker: 'IBSZ', name, afterSplit: true, splits: {},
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
    const final = (text: string): boolean => !text.includes('Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent by themselves; after that, the run page shows the new orders and "Resend to Telegram" sends them.') && !text.includes('The earlier orders used the last close because no pre-market price was available; these use the pre-market price.')
    const entryOf = async (day: string) => (await repos.splitCalendarRepo.listForTicker('IBSZ')).find((e) => e.effectiveOn === day)!
    const skipText = (day: string, num: number, den: number): string => [
      t('ib-skipped-split-expected', 'en', { name, ticker: 'IBSZ', date: day, ratio: t('ib-expected-ratio', 'en', { num, den }) }), t('ib-skipped-retry', 'en', { until: '15:00' }), t('ib-skipped-held', 'en'),
    ].join(' ')

    // ---- 1. day 1: the read tells of the entry, the first buy goes out and is booked
    list.rows = [...list.rows, { symbol: 'IBSZ', effectiveOn: z2, ratio: '2 : 1' }]
    const r1 = await k.calendar(z1, calendar)
    c.ok(typeof r1 === 'object' && r1.announced === 1 && same(k.texts(), [advance('IBSZ', 2, 1, z2, runsOn(runs))]), `the read of ${z1} tells of IBSZ's 2-for-1 on ${z2} once: ${JSON.stringify(k.texts())}`)
    const day1 = await pass(k, z1, '04:30')
    c.ok(day1.counts.sent === 1 && day1.msgs.length === 1 && day1.msgs[0]!.includes(head(name, 'IBSZ', z1)), `the job sent the first buy of ${z1}`)
    k.clock(z1, '10:00')
    await k.book('buy', 98, '10.00', z1)
    await k.evening(z1)

    // ---- 2. day 2: the list drops the entry, so the 04:15 read counts one miss; it is still open, the 04:30 pass skips the day and holds it
    list.rows = list.rows.filter((r) => r.symbol !== 'IBSZ')
    const told = k.texts().length
    const r2 = await k.calendar(z2, calendar)
    const miss = await entryOf(z2)
    c.ok(typeof r2 === 'object' && r2.announced === 0 && miss.missed === 1 && miss.dismissedAt === null && k.texts().length === told, 'the 04:15 read of day 2 counts one miss: the entry is still open, nothing is told')
    const skip = await pass(k, z2, '04:30')
    c.ok(same(skip.counts, { sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 }) && same(skip.msgs, [skipText(z2, 2, 1)]), `the 04:30 pass skips the day with the retry and held lines: ${JSON.stringify(skip.msgs)}`)
    c.ok(same(await dayRows(k, z2), ['skipped']) && (await repos.ibHoldRepo.listForRun(id)).length === 1, 'one skipped row and one day hold')
    const retry = await pass(k, z2, '05:00')
    c.ok(same(retry.counts, { sent: 0, paused: 0, skipped: 0, waiting: 1, failed: 0 }) && retry.msgs.length === 0, `the 05:00 pass counts the run waiting and sends nothing: ${JSON.stringify(retry.counts)}`)

    // ---- 3. 12:15: the second miss makes the entry gone; the orders go out first, then the owner is told
    const texts0 = k.texts().length
    const r3 = await k.calendar(z2, calendar, '12:15')
    const gone = k.texts().slice(texts0)
    c.ok(typeof r3 === 'object' && (await entryOf(z2)).missed === 2, 'the 12:15 read counts the second miss: the entry is gone')
    c.ok(gone.length === 2 && gone[0]!.includes(head(name, 'IBSZ', z2)) && gone[1] === `${goneText('IBSZ', z2)} ${t('calendar-gone-sent', 'en', { list: runs })}`,
      `two messages, the orders of ${z2} and then the gone message that says they were sent: ${JSON.stringify(gone)}`)
    c.ok(k.normalLines(z2, true).every((line) => gone[0]!.includes(line)) && final(gone[0]!), "the orders message holds the day's rows and is final (the pre-market price)")
    const page2 = await k.detail()
    c.ok(same(await dayRows(k, z2), ['resend', 'skipped']) && (await repos.ibHoldRepo.listForRun(id)).length === 0 && page2.sent === 'same' && page2.plan.provisional === false, 'the day has its skipped row and one resend row, no hold; the run page says the orders are sent and final')

    // ---- 4. the 20:15 read of day 2 lists a new entry: it is told, and nothing else is sent or written
    await k.evening(z2)
    await k.settle(z2) // nothing filled on day 2: the orders of day 3 are not on assumed fills
    list.rows = [...list.rows, { symbol: 'IBSZ', effectiveOn: z3, ratio: '3 : 2' }]
    const texts1 = k.texts().length
    const rows1 = (await k.log()).length
    const r4 = await k.calendar(z2, calendar, '20:15')
    c.ok(typeof r4 === 'object' && r4.announced === 1 && same(k.texts().slice(texts1), [advance('IBSZ', 3, 2, z3, runsOn(runs))]) && (await k.log()).length === rows1,
      'the 20:15 read sends no orders and writes no row: its one message is the advance notice of the 3-for-2 on day 3')

    // ---- 5. day 3: the entry is listed, the 04:30 pass skips the day; the owner's dismissal sends the orders once
    const r5 = await k.calendar(z3, calendar)
    c.ok(typeof r5 === 'object' && r5.announced === 0 && list.asked.at(-1) === addDays(z2, -14) && (await entryOf(z3)).missed === 0 && k.texts().length === texts1 + 1, 'the 04:15 read of day 3 sees the entry and tells nothing again')
    const skip3 = await pass(k, z3, '04:30')
    c.ok(same(skip3.counts, { sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 }) && same(skip3.msgs, [skipText(z3, 3, 2)]) && same(await dayRows(k, z3), ['skipped']) && (await repos.ibHoldRepo.listForRun(id)).length === 1,
      `the 04:30 pass of day 3 skips the day: one message, one skipped row, one day hold: ${JSON.stringify(skip3.msgs)}`)
    k.clock(z3, '10:00')
    const texts2 = k.texts().length
    const web0 = k.httpSent.length
    const entry = await entryOf(z3)
    const dismissed = await k.send('POST', `/split-calendar/${entry.id}/decision`, { action: 'dismiss' })
    const web = k.httpSent.slice(web0)
    c.ok(dismissed.status === 200 && same(await jsonOf(dismissed), { ok: true }) && web.length === 1 && web[0]!.includes(head(name, 'IBSZ', z3)) && k.texts().length === texts2,
      `POST /split-calendar/:id/decision dismiss -> 200 { ok: true }: exactly one message, the orders of ${z3}: ${JSON.stringify(web.map((x) => x.slice(0, 60)))}`)
    c.ok(k.normalLines(z3, true).every((line) => web[0]!.includes(line)) && final(web[0]!), "the orders message holds the day's rows and is final (the pre-market price)")
    const page3 = await k.detail()
    c.ok(same(await dayRows(k, z3), ['resend', 'skipped']) && (await repos.ibHoldRepo.listForRun(id)).length === 0 && page3.sent === 'same' && page3.plan.provisional === false, 'the day has its skipped row and one resend row, no hold, the orders stand as sent and final')
    const again = await k.send('POST', `/split-calendar/${entry.id}/decision`, { action: 'dismiss' })
    c.ok(again.status === 409 && (await jsonOf(again)).error === 'not-open' && k.httpSent.length === web0 + 1 && k.texts().length === texts2, 'a second dismissal -> 409 not-open and nothing is sent, by the route or by the job')
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'closed' })).status === 200, 'the run of IBSZ is closed')
  } finally {
    k.restore()
  }
}
