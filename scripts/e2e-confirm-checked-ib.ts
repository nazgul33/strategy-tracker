/**
 * Confirm checked on an Infinite Buying run (CCIB: 20 splits, pool 2000.00, cost 0): the first buy of day 1 is assumed filled (the 04:30 job of day 2,
 * a stored close of 40.00 under the order's 44.00). The press the web builds ticks that assumed order; it settles the day by hand: `settled` 1, the day
 * marked `manual`; day 2's sent orders no longer match the books, which the answer says (`orders: 'differ'`) and the plain notice tells, with the
 * stored parts unchanged. The Undo route undoes the settle, the orders match again and nothing is sent. Days are the first trading days of 2028, after every
 * other story, on a clock and a fake provider of the story's own.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { booksChanged, partsText } from './e2e-ib-day-kit'
import { has, webBodies, type DayAnswer, type ViewGroupWire } from './e2e-confirm-checked-kit'
import { makeIbKit, SPLITS } from './e2e-ib-kit'
import { closeOthers } from './e2e-split-calendar-ib-kit'

const TICKER = 'CCIB'
const NAME = 'E2E confirm checked IB'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkIbConfirmChecked(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps): Promise<void> {
  const day1: ISODate = nextTradingDay('2028-01-02')
  const day2 = nextTradingDay(day1)
  const closes = { [prevTradingDay(day1)]: '40.00', [day1]: '40.00', [day2]: '40.00' }
  const sent: { text: string }[] = []
  const deps: DayDeps = { ...dayDeps, send: async (chat, text, extra) => { sent.push({ text }); await dayDeps.send(chat, text, extra) } }
  const k = makeIbKit(c, deps, http, sent, {
    ticker: TICKER, name: NAME, closes, highs: { [day1]: '40.60', [day2]: '40.40' },
    pre: Object.fromEntries(Object.keys(closes).map((d) => [nextTradingDay(d), closes[d]!])),
  })
  k.install()
  try {
    k.clock(day1, '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name: NAME, ticker: TICKER, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, `POST /api/ib/runs ${TICKER} (20 splits, pool 2000.00) -> 201`)
    k.state.id = ((await jsonOf(created)) as { id: number }).id
    const base = `/ib/runs/${k.state.id}`
    const fillsOf = async (): Promise<any[]> => k.get(`${base}/fills`)
    const marksOf = async (): Promise<string[]> => (await k.repos.ibSettledDayRepo.listForRun(k.state.id)).map((m) => `${m.tradeDate} ${m.how}`)

    // ---- day 1: the first buy is sent; day 2: it is assumed filled at the close ---------------------------------------------------------------------
    const first: any = await k.job(day1)
    c.ok(first.sent === 1, `day ${day1}: the 04:30 job sends the first buy: ${JSON.stringify(first)}`)
    const stored: any = await k.evening(day1)
    k.clock(day1, '17:05')
    c.ok(stored.stored === 1 && stored.behind === 0, `the evening job of ${day1} stores the close of ${TICKER}`)
    k.clock(day2, '04:30')
    const second: any = await k.job(day2)
    k.clock(day2, '10:00')
    const open = await k.detail()
    c.ok(second.sent === 1 && open.pendingCount === 1 && (await fillsOf()).length === 0 && (await marksOf()).length === 0 && open.lastSettle === null,
      `day ${day2}: day ${day1} is assumed filled (one day pending), nothing is booked and no day is marked`)

    // ---- the view and the press the web builds: the assumed order ticked -----------------------------------------------------------------------------
    const viewRes = await k.send('GET', `${base}/pending/view`)
    const groups = ((await jsonOf(viewRes)) as { groups: ViewGroupWire[] }).groups
    const [group] = groups
    const [main, ladder] = group!.lines.map((l) => l.left!)
    const tagOf = (side: typeof main) => side.tags.find((t) => t.t === 'assumed')
    c.ok(viewRes.status === 200 && groups.length === 1 && group!.day === day1 && group!.assumed !== null && group!.assumed.close === '400000' && group!.lines.length === 2 && group!.lines.every((l) => l.kind === 'new' && l.right === null)
      && main.key === 'A0' && main.badge === 'assumed' && has(tagOf(main), { outcome: 'filled', kind: 'main', closeSays: 'close-le-limit' }) && main.handOnly === null
      && ladder.key === 'A1' && has(tagOf(ladder), { outcome: 'not-filled', kind: 'ladder' }) && ladder.handOnly === 'not-judged',
    `GET ${base}/pending/view: one assumed day (${day1}), close 40.00: the first buy A0 is filled by the close, the ladder row A1 is not and is held back: ${JSON.stringify(group?.lines.map((l) => [l.left?.key, l.left?.handOnly]))}`)
    // New ticks A0 alone: the close judges it filled and leaves the ladder row to the owner. The owner's broker shows the ladder buy filled too, so
    // he ticks A1 by hand: the settle books both, the books differ from the assumption and the orders sent on day 2 no longer match them.
    const newOnly = webBodies(groups)
    c.ok(newOnly.length === 1 && same(newOnly[0]!.body.groups.map((g) => [g.day, g.side, g.take, g.delete, g.settle]), [[day1, null, [], [], { filled: [0] }]]), 'New alone builds the settle { filled: [0] }: the ladder row is held back')
    const bodies = webBodies(groups, [{ day: day1, side: null, key: 'A1' }])
    c.ok(bodies.length === 1 && bodies[0]!.runId === k.state.id && same(bodies[0]!.body.groups.map((g) => [g.day, g.side, g.take, g.delete, g.settle]), [[day1, null, [], [], { filled: [0, 1] }]]),
      'with A1 ticked by hand the web builds one press body: the day with settle { filled: [0, 1] } and no take or delete')
    const sentBefore = k.httpSent.length
    const parts = await partsText(k, day2)
    const res = await k.send('POST', `${base}/pending/confirm-checked`, bodies[0]!.body)
    const answer = (await jsonOf(res)) as { days: DayAnswer[]; ask: unknown; orders: string | null }
    c.ok(res.status === 200 && answer.ask === null && answer.days.length === 1 && has(answer.days[0], { day: day1, groups: [day1], status: 'done', booked: 2, deleted: 0, cleared: 0, applied: 0, settled: 1, refused: [] }) && answer.orders === 'differ',
      `Confirm checked -> day ${day1} done: settled 1, booked 2, and the sent orders now differ: ${JSON.stringify(answer)}`)
    const marks = await marksOf()
    const settled = await k.detail()
    c.ok(same(marks, [`${day1} manual`]) && (await fillsOf()).length === 2 && settled.pendingCount === 0 && settled.lastSettle?.how === 'manual' && settled.lastSettle.undoable === true,
      `the day is marked manual and its two buys are booked; the run page's last settle can be undone: ${JSON.stringify(marks)}`)
    c.ok(same(k.httpSent.slice(sentBefore), [booksChanged(k, day2)]) && (await partsText(k, day2)) === parts && settled.sent === 'differs',
      `the one message is the plain notice of day ${day2}, its stored parts are as sent: ${JSON.stringify(k.httpSent.slice(sentBefore))}`)

    // ---- the Undo route undoes it ----------------------------------------------------------------------------------------------------------------
    const toldBefore = k.httpSent.length
    const undone = await k.send('DELETE', `${base}/settles/${settled.lastSettle.id}`)
    const undoneBody = await jsonOf(undone)
    const reopened = await k.detail()
    c.ok(undone.status === 200 && same(undoneBody.days, [day1]) && undoneBody.fills === 2 && undoneBody.orders === null && k.httpSent.length === toldBefore && reopened.sent === 'same' && (await partsText(k, day2)) === parts && (await fillsOf()).length === 0 && (await marksOf()).length === 0 && reopened.pendingCount === 1 && reopened.lastSettle === null,
      `DELETE ${base}/settles/${settled.lastSettle.id} -> 200: the fill and the mark are gone and day ${day1} is assumed again; the sent orders match and nothing is sent: ${JSON.stringify(undoneBody)}`)

    c.ok((await k.send('PATCH', base, { status: 'closed' })).status === 200, `the ${TICKER} run is closed -> 200`)
  } finally {
    k.restore()
  }
}
