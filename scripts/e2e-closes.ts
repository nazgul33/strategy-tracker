/**
 * The closes story (G9): four tickers of its own over 2027-10-04 to 2027-10-07 (EDT), on the story's own clock and a fake provider that answers the
 * ten sessions ending at the last finished one, through the real morning catch-up `catchUpCloses`, the real evening job `runEveningCloses`, the real
 * repositories, the real daily hook and the real routes (e2e-closes-kit.ts). CLGA is an active mean-reversion run, CLHT a paused one (its provider fails
 * all story), CLPA a paused VR run, CLCL an active IB run that is closed on day 2; the seeded closes are the ten sessions 2027-09-20 to 2027-10-01
 * (CLGA without 09-29, CLHT up to 09-28). Every job of the story runs on one set of dependencies, so that the once-a-day guards hold.
 *   Mon 10-04  07:30 the answer's missing day is backfilled insert-only and the changed close is logged and reported; the 07:30 line names CLHT;
 *              17:00 the evening job stores the day for the three that answer
 *   Tue 10-05  10:00 the IB run is closed; 17:00, 18:00 and 19:00 (and 19:30) the closed run's close day is asked every time, the 19:00 line is
 *              sent once; Wed 10-06 07:30 the closed run's close arrives, its reading moves, the 07:30 line names the two still missing
 *   Wed 10-06  17:00 to 19:00 only CLHT fails; CLPA's answer backfills 10-05
 *   Thu 10-07  07:30 CLHT's run of missing closes is six days: the final line, once; a second catch-up sends nothing; the closed run is as it was
 */
import { t } from '../packages/telegram/src/i18n'
import { catchUpCloses } from '../apps/server/src/pipeline/close-catchup'
import { runEveningCloses } from '../apps/server/src/pipeline/evening-closes'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { makeDailyChangedHook } from '../apps/server/src/wire/ib-after-closes'
import { e2eDaily, jsonOf, spiedHook, type E2eCtx } from './e2e-ctx'
import { CL, GA, HT, PA, SEEDED, makeClosesKit, type Repos } from './e2e-closes-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkCloses(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, sent: { chat: string; text: string }[]): Promise<void> {
  const k = makeClosesKit(dayDeps, http, repos)
  const realNow = http.now
  const realToday = http.today
  const { hook, calls } = spiedHook(makeDailyChangedHook({ ...k.deps, now: k.now }))
  e2eDaily.hook = hook
  k.capture()
  try {
    const get = async (path: string) => jsonOf(await c.req('GET', path, undefined, c.token))
    const morning = async (): Promise<void> => { await catchUpCloses(k.deps, k.deps.today()); await hook.idle() }
    const evening = async (): Promise<unknown> => { const res = await runEveningCloses(k.deps); await hook.idle(); return res }
    /** The texts sent since a mark, and the request mark. */
    const mark = () => ({ texts: sent.length, requests: k.requests.length })
    const since = (m: { texts: number; requests: number }) => ({ texts: sent.slice(m.texts).map((s) => s.text), asked: k.since(m.requests) })
    const missingEvening = (date: string, tickers: string) => t('closes-missing-evening', 'en', { date, tickers })
    const all = mark()
    const [d1, d2, d3, d4] = ['2027-10-04', '2027-10-05', '2027-10-06', '2027-10-07']
    const lastTen = SEEDED // 09-20 to 10-01

    // ---- Monday 10-04, 07:00: the runs, through the routes, and the seeded closes
    k.at(d1, '07:00:00')
    await k.seed()
    const post = async (path: string, body: unknown): Promise<number> => { const res = await c.req('POST', path, body, c.token); const json = await jsonOf(res); c.ok(res.status === 201, `POST /api${path} ${JSON.stringify(body).slice(0, 60)} -> 201`); return json.id }
    const patch = async (path: string, status: string): Promise<void> => { const res = await c.req('PATCH', path, { status }, c.token); c.ok(res.status === 200, `PATCH /api${path} ${status} -> 200`) }
    await post('/mr/runs', { name: 'E2E closes GA', ticker: GA, poolCents: 100_000, costPpm: 1_000 })
    const ht = await post('/mr/runs', { name: 'E2E closes HT', ticker: HT, poolCents: 100_000, costPpm: 1_000 })
    await patch(`/mr/runs/${ht}`, 'paused')
    const pa = await post('/vr/runs', { name: 'E2E closes PA', ticker: PA, cashCents: 1_000_000 })
    await patch(`/vr/runs/${pa}`, 'paused')
    const cl = await post('/ib/runs', { name: 'E2E closes CL', ticker: CL, poolCents: 200_000, splits: 20, compounding: false, costPpm: 0 })
    c.ok((await k.stored(GA)).length === 9 && (await k.stored(HT)).length === 7 && (await k.stored(PA)).length === 10 && (await k.stored(CL)).length === 10 && !(await k.stored(GA)).some(([d]) => d === '2027-09-29'),
      'the seeded closes: ten sessions 09-20 to 10-01 for CLPA and CLCL, CLGA without 09-29, CLHT up to 09-28')

    // ---- Monday 07:30: the answer's missing day is backfilled, the close that changed is logged, the 07:30 line names CLHT
    k.at(d1, '07:30:00')
    k.price(GA, lastTen, '10.50')
    k.price(PA, ['2027-10-01'], '20.10')
    const m1 = mark()
    await morning()
    const r1 = since(m1)
    const wantGa = lastTen.map((d): [string, string] => [d, d === '2027-09-29' || d === '2027-10-01' ? '10.50' : '10.00'])
    c.ok(same(await k.stored(GA), wantGa), 'CLGA: 09-29 is backfilled at 10.50, its other seeded days stay at 10.00 (insert-only), 10-01 (the expected day) is stored at 10.50')
    c.ok(same(await k.stored(PA), lastTen.map((d) => [d, d === '2027-10-01' ? '20.10' : '20.00'])), 'CLPA: 10-01 is stored at 20.10, its other days stay at 20.00')
    c.ok(same(calls.filter((x) => x.startsWith(GA)), [`${GA} 2027-09-29`, `${GA} 2027-10-01`]) && same(calls.filter((x) => x.startsWith(PA)), [`${PA} 2027-10-01`]),
      `the daily hook was told the days that changed: ${calls.join('; ')}`)
    c.ok(same(k.changed, ['[closes] changed CLGA 2027-10-01 10.0000 -> 10.5000 (close)', '[closes] changed CLPA 2027-10-01 20.0000 -> 20.1000 (close)']), `the changed closes were logged, nothing else: ${JSON.stringify(k.changed)}`)
    c.ok(same(r1.asked, [GA, HT, PA]), `the catch-up asked CLGA (a hole), CLHT and CLPA (paused), not CLCL: ${r1.asked}`)
    c.ok(same(r1.texts, [t('closes-missing-morning', 'en', { list: 'CLHT 2027-09-29, 2027-09-30, 2027-10-01' })]), `exactly one message, the 07:30 line naming CLHT: ${JSON.stringify(r1.texts)}`)

    // ---- Monday 17:00: the evening job stores the day for the three that answer
    k.at(d1, '17:00:00')
    k.price(GA, [d1], '10.40')
    k.price(PA, [d1], '20.20')
    k.price(CL, [d1], '9.80')
    const m2 = mark()
    const e2 = await evening()
    const r2 = since(m2)
    const onDay1 = await Promise.all([GA, PA, CL].map((tk) => k.stored(tk, d1)))
    c.ok(same(e2, { stored: 3, behind: 1 }) && same(onDay1, [[[d1, '10.40']], [[d1, '20.20']], [[d1, '9.80']]]) && (await k.stored(HT, d1)).length === 0,
      `17:00: ${d1} is stored for CLGA 10.40, CLPA 20.20 and CLCL 9.80, not for CLHT: ${JSON.stringify(e2)}`)
    c.ok(same(r2.asked, [GA, HT, PA, CL]) && r2.texts.length === 0, 'the 17:00 run asked the four tickers and sent no message')

    // ---- Tuesday 10:00: the IB run is closed
    k.at(d2, '10:00:00')
    await patch(`/ib/runs/${cl}`, 'closed')
    const closed = await get(`/ib/runs/${cl}`)
    c.ok(closed.run.status === 'closed' && closed.run.closedOn === d2 && closed.lastClose.date === d1 && closed.lastClose.close === '98000', `CLCL is closed on ${d2}; its last close is ${d1}'s 9.80: ${JSON.stringify(closed.lastClose)}`)

    // ---- Tuesday evening: three tickers fail, the closed run's close day is asked every time, one 19:00 line
    k.price(GA, [d2], '10.30')
    for (const tk of [HT, PA, CL]) k.fail(tk, true)
    const evenings: [string, { stored: number; behind: number }, string[], string[]][] = []
    for (const time of ['17:00:00', '18:00:00', '19:00:00', '19:30:00']) {
      k.at(d2, time)
      const m = mark()
      const res = (await evening()) as { stored: number; behind: number }
      evenings.push([time, res, since(m).asked, since(m).texts])
    }
    c.ok(same(evenings.map((e) => [e[0], e[1], e[2]]), [
      ['17:00:00', { stored: 1, behind: 3 }, [GA, HT, PA, CL]], ['18:00:00', { stored: 0, behind: 3 }, [HT, PA, CL]],
      ['19:00:00', { stored: 0, behind: 3 }, [HT, PA, CL]], ['19:30:00', { stored: 0, behind: 3 }, [HT, PA, CL]],
    ]), `${d2} evening: CLGA stored at 17:00, CLHT, CLPA and the closed CLCL asked at every run: ${JSON.stringify(evenings.map((e) => [e[0], e[1], e[2]]))}`)
    const line = missingEvening(d2, 'CLHT, CLPA, CLCL')
    c.ok(same(evenings.map((e) => e[3]), [[], [], [line], []]), `no message at 17:00 and 18:00, exactly one at 19:00, none at 19:30: ${JSON.stringify(evenings.map((e) => e[3]))}`)
    const rows = (await repos.notificationRepo.listBefore(null, 200)).filter((n) => n.text === line)
    c.ok(rows.length === 1 && rows[0]!.chatId === 'chat-1' && rows[0]!.runId === null, 'one notifications row for the 19:00 line, for chat-1, with no run')
    c.ok(same(await k.stored(GA, d2), [[d2, '10.30']]) && (await k.stored(PA, d2)).length === 0 && (await k.stored(CL, d2)).length === 0, `${d2}'s close is stored for CLGA only`)

    // ---- Wednesday 07:30: the closed run's close arrives; the two others are named
    k.at(d3, '07:30:00')
    k.fail(CL, false)
    k.price(CL, [d2], '9.70')
    const m3 = mark()
    await morning()
    const r3 = since(m3)
    const reading = async () => {
      const d = await get(`/ib/runs/${cl}`)
      return { lastClose: d.lastClose, books: d.books, planLastClose: d.plan.lastClose, cycle: d.cycle }
    }
    const afterClose = await reading()
    c.ok(same(await k.stored(CL, d2), [[d2, '9.70']]) && afterClose.lastClose.date === d2 && afterClose.lastClose.close === '97000', `CLCL's ${d2} close is stored at 9.70 and the closed run reads it: ${JSON.stringify(afterClose.lastClose)}`)
    c.ok(same(r3.asked, [HT, PA, CL]), `the catch-up asked CLHT, CLPA and the closed run's close day, not CLGA: ${r3.asked}`)
    c.ok(same(r3.texts, [t('closes-missing-morning', 'en', { list: 'CLHT 2027-09-29, 2027-09-30, 2027-10-01, 2027-10-04, 2027-10-05; CLPA 2027-10-05' })]), `one message, the 07:30 line: ${JSON.stringify(r3.texts)}`)
    c.ok((await repos.ibDayLogRepo.listLight(cl)).length === 0 && !r3.texts.some((x) => x.includes(CL)), 'no orders message and no day log row for the closed run')

    // ---- Wednesday evening: only CLHT fails; CLPA's answer backfills 10-05
    k.at(d3, '17:00:00')
    k.fail(PA, false)
    k.price(PA, [d2], '20.30')
    k.price(PA, [d3], '20.40')
    k.price(GA, [d3], '10.20')
    const wed: [{ stored: number; behind: number }, string[], string[]][] = []
    for (const time of ['17:00:00', '18:00:00', '19:00:00']) {
      k.at(d3, time)
      const m = mark()
      const res = (await evening()) as { stored: number; behind: number }
      wed.push([res, since(m).asked, since(m).texts])
    }
    c.ok(same(wed, [[{ stored: 2, behind: 1 }, [GA, HT, PA], []], [{ stored: 0, behind: 1 }, [HT], []], [{ stored: 0, behind: 1 }, [HT], []]]),
      `${d3} evening: CLHT asked at each run and no message, CLCL not asked: ${JSON.stringify(wed)}`)
    c.ok(same(await k.stored(PA, d1), [[d1, '20.20'], [d2, '20.30'], [d3, '20.40']]), `CLPA: ${d2} is backfilled at 20.30 and ${d3} stored at 20.40`)

    // ---- Thursday 07:30: the final line, once
    k.at(d4, '07:30:00')
    const m4 = mark()
    await morning()
    const r4 = since(m4)
    const gaveUp = t('closes-gave-up', 'en', { ticker: HT, date: '2027-09-28' })
    c.ok(same(r4.asked, [HT, PA]) && same(r4.texts, [gaveUp]),
      `${d4}: CLHT's run of missing closes is six days: the final line and no 07:30 line; CLPA asked once and unchanged: ${JSON.stringify(r4)}`)
    const m5 = mark()
    await morning()
    const r5 = since(m5)
    c.ok(same(r5.asked, [HT, PA]) && r5.texts.length === 0, 'a second catch-up that morning asks CLHT and CLPA again and sends nothing')
    c.ok(same(await reading(), afterClose), "the closed run's last close, books, plan.lastClose and cycle are as they were on Wednesday morning")
    c.ok(same(sent.slice(all.texts).map((s) => s.text), [r1.texts[0], line, r3.texts[0], gaveUp]), 'the story sent exactly four messages, in order: the 07:30 line, the 19:00 line, the 07:30 line and the final line')
    c.ok(same(k.changed, ['[closes] changed CLGA 2027-10-01 10.0000 -> 10.5000 (close)', '[closes] changed CLPA 2027-10-01 20.0000 -> 20.1000 (close)']), 'no later write changed a stored close: the log holds the two lines of Monday morning')
  } finally {
    k.release()
    e2eDaily.hook = null
    http.now = realNow
    http.today = realToday
  }
}
