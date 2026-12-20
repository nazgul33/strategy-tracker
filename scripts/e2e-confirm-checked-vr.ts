/**
 * Confirm checked on a Value Rebalancing run (CCVR): the 30 rungs of the cycle's buy ladder, filled on one day and shown on three screenshots whose
 * rows overlap (rungs 1-14, 10-24 and 20-30), through the real capture route. Three fills typed by hand for rungs 3-5 pair with their rows as `same`;
 * the press books the other 27 and clears the three, and the typed fills take their rows' order price, so that a fourth screenshot of rungs 3-5 leaves
 * nothing waiting and nothing marked (call 9). The press body is built by the web's own tick model; the marks the typed fills cause are explained by
 * the view, so New ticks all 27 rows.
 */
import { prevTradingDay } from '../packages/calendar/src/index'
import { formatUsd } from '../packages/core/src/money'
import type { HttpDeps } from '../apps/server/src/http/app'
import { runMorningPipeline, type DayDeps } from '../apps/server/src/pipeline/day'
import { jsonOf, type E2eCtx, type VisionFill } from './e2e-ctx'
import { has, webBodies, type DayAnswer, type ViewGroupWire } from './e2e-confirm-checked-kit'
import { formOf, pngOf } from './e2e-photo'
import { only, type Pool, type Repos } from './e2e-price-bars-kit'
import { storingCloses } from './e2e-vr'
import { shownOf } from './e2e-vr-press'

const TICKER = 'CCVR'
const ORDER_TYPE = '매수/LOC'
/** Each rung is its own order, placed one second after the one before. */
const orderTimeOf = (n: number): string => `22:00:${String(n).padStart(2, '0')}`
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkVrConfirmChecked(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, seeded: Repos, db: Pool): Promise<void> {
  const today = http.today()
  const prev = prevTradingDay(today)
  const call = (method: string, path: string, body?: unknown) => c.req(method, path, body, c.token)
  const created = await call('POST', '/vr/runs', { name: 'E2E confirm checked VR', ticker: TICKER, cashCents: 10_000_000 })
  c.ok(created.status === 201, `POST /api/vr/runs ${TICKER} -> 201`)
  const id = ((await jsonOf(created)) as { id: number }).id
  const base = `/vr/runs/${id}`
  const detail = async () => jsonOf(await call('GET', base))
  const pendingOf = (): Promise<any[]> => shownOf(call, id)
  const fillsOf = async (): Promise<any[]> => jsonOf(await call('GET', `${base}/fills`))
  const viewOf = async (): Promise<ViewGroupWire[]> => ((await jsonOf(await call('GET', `${base}/pending/view`))) as { groups: ViewGroupWire[] }).groups

  // ---- cycle 1: 200 shares bought the day before open it today, and its buy ladder has 30 rungs ----------------------------------------------
  const opening = await call('POST', `${base}/fills`, { side: 'buy', shares: 200, price: '180.00', fee: '0.50', filledOn: prev })
  c.ok(opening.status === 201, `POST ${base}/fills opening buy 200 sh @ 180.00 dated ${prev} -> 201`)
  // The morning job serves this run alone; the closes are stored as main.ts stores them.
  const alone: DayDeps = {
    ...storingCloses(dayDeps, seeded.priceHistoryRepo),
    repos: { ...dayDeps.repos, runRepo: only(dayDeps.repos.runRepo, () => false), vrRunRepo: only(dayDeps.repos.vrRunRepo, (r) => r.ticker === TICKER), ibRunRepo: only(dayDeps.repos.ibRunRepo, () => false) },
  }
  c.ok((await runMorningPipeline(alone)) === 'sent', `the morning job opens cycle 1 of ${TICKER}`)
  const d0 = await detail()
  const rungs = d0.ladder.buy as { price: string; shares: number }[]
  c.ok(d0.cycle?.seq === 1 && d0.cycle.startDate === today && rungs.length === 30 && d0.pendingCount === 0 && d0.books.shares === 200,
    `cycle 1 opened on ${today} with 200 sh, a ladder of ${rungs.length} buy rungs of ${rungs[0]?.shares} sh, nothing waiting`)
  // a rung's fill as the broker's list shows it: the order's type, price, shares and time are read with it (so a row has an order identity)
  const read = (n: number): VisionFill => ({ side: 'buy', ticker: TICKER, shares: rungs[n - 1]!.shares, price: formatUsd(BigInt(rungs[n - 1]!.price)), date: today, orderType: ORDER_TYPE, orderPrice: formatUsd(BigInt(rungs[n - 1]!.price)), orderedShares: rungs[n - 1]!.shares, orderTime: orderTimeOf(n) })
  const rungsOf = (from: number, to: number): VisionFill[] => Array.from({ length: to - from + 1 }, (_, i) => read(from + i))

  // ---- three screenshots of one buy day, their rungs overlapping ----------------------------------------------------------------------------
  const upload = async (fills: VisionFill[], name: string): Promise<any> => {
    const res = await c.upload(fills, formOf(pngOf(`e2e-confirm-checked-${name}`, `${name}.png`), { runId: id }))
    c.ok(res.status === 200, `upload ${name} -> 200 (got ${res.status})`)
    const events = ((await jsonOf(res)) as { events: any[] }).events
    return events.length === 1 && events[0].type === 'vr-outcome' ? events[0].outcome : events
  }
  const shots = [await upload(rungsOf(1, 14), 'vr-1-14'), await upload(rungsOf(10, 24), 'vr-10-24'), await upload(rungsOf(20, 30), 'vr-20-30')]
  c.ok(shots.map((o) => o.waiting).join() === '14,10,6' && shots.every((o) => o.possibleDuplicates === 0) && (await pendingOf()).length === 30,
    `the three screenshots leave 30 rows waiting (14, 10 and 6 new ones; the overlap is dropped against the rows): ${JSON.stringify(shots)}`)

  // ---- three fills typed by hand for rungs 3 to 5 ---------------------------------------------------------------------------------------------
  const typedIds: number[] = []
  for (const n of [3, 4, 5]) {
    const res = await call('POST', `${base}/fills`, { side: 'buy', shares: rungs[n - 1]!.shares, price: formatUsd(BigInt(rungs[n - 1]!.price)), fee: '0.10', filledOn: today })
    c.ok(res.status === 201, `POST ${base}/fills typed rung ${n} (${rungs[n - 1]!.shares} sh @ ${formatUsd(BigInt(rungs[n - 1]!.price))}) -> 201`)
    typedIds.push(((await jsonOf(res)) as { id: number }).id)
  }
  const booked = await fillsOf()
  c.ok(booked.length === 4 && typedIds.every((fid) => booked.some((f) => f.id === fid && f.orderPrice === null)), 'the typed fills carry no order price')

  const groups = await viewOf()
  const [group] = groups
  const lefts = (group?.lines ?? []).flatMap((l) => (l.left === null ? [] : [l]))
  const sameLines = (group?.lines ?? []).filter((l) => l.kind === 'same')
  c.ok(groups.length === 1 && group!.day === today && group!.side === 'buy' && lefts.length === 30 && group!.lines.length === 30 && group!.shots.map((s) => s.ordinal).join() === '1,2,3' && group!.shots.map((s) => s.rows).join() === '14,10,6',
    `GET ${base}/pending/view: one group (${today} buy) with 30 left lines, shots 1 to 3 holding 14, 10 and 6 rows: ${JSON.stringify(group?.shots)}`)
  c.ok(sameLines.length === 3 && same(sameLines.map((l) => l.right!.key).sort(), typedIds.map((fid) => `R${fid}`).sort()) && group!.lines.filter((l) => l.kind === 'new').length === 27,
    'the three typed fills pair with their rows as `same`, the other 27 lines are new')

  // ---- the press, built by the web's tick model ----------------------------------------------------------------------------------------------------
  // The typed fills have no order price, so the view marks every other row of the lot (same day, shares and side) as a possible duplicate of one of
  // them. The mark cites a booked fill of the day that the group's right side holds, so the view explains it (decision 14): the mark stays a note
  // on the row, which is not hand only, and New ticks all 27.
  const newLines = group!.lines.filter((l) => l.kind === 'new')
  const explained = (l: ViewGroupWire['lines'][number]) => l.left!.tags.some((t) => t.t === 'mark' && t.kind === 'booked' && t.explained === true)
  const bodies = webBodies(groups)
  const [press] = bodies
  c.ok(newLines.length === 27 && newLines.every((l) => l.left!.handOnly === null && explained(l)) && press?.body.groups[0]?.take.length === 27,
    'New ticks all 27 new rows: each carries a mark against a typed fill of its lot, which the view explains, so none is hand only')
  c.ok(bodies.length === 1 && press!.runId === id && press!.body.groups.length === 1 && press!.body.groups[0]!.take.length === 27 && press!.body.groups[0]!.delete.length === 0 && press!.body.groups[0]!.version === group!.version,
    'the web builds one press body: 27 rows taken, nothing deleted, the version the view carried')
  const res = await call('POST', `${base}/pending/confirm-checked`, press!.body)
  const answer = (await jsonOf(res)) as { days: DayAnswer[]; ask: unknown }
  c.ok(res.status === 200 && answer.ask === null && answer.days.length === 1 && has(answer.days[0], { day: today, groups: [`${today}:buy`], status: 'done', booked: 27, deleted: 0, cleared: 3, applied: 0, settled: 0, refused: [] }),
    `Confirm checked -> day ${today} done: booked 27, cleared 3: ${JSON.stringify(answer)}`)
  const after = await fillsOf()
  c.ok((await pendingOf()).length === 0 && (await viewOf()).length === 0 && (await detail()).pendingCount === 0, 'no row of the day waits, and the view is empty')
  const own = (f: any) => [f.id, f.side, f.shares, f.price, f.fee, f.filledOn, f.source]
  c.ok(after.length === 31 && booked.every((f) => same(own(after.find((x) => x.id === f.id) ?? {}), own(f))),
    'every fill booked before still exists (the opening buy and the three typed ones), with its own shares, price, fee and date')
  const [stored] = (await db.query('SELECT id, order_price, order_type, ordered_shares, order_time, source FROM vr_fills WHERE id IN (?, ?, ?) ORDER BY id', typedIds)) as [any[], unknown]
  c.ok(stored.length === 3 && stored.every((f, i) => f.id === typedIds[i] && String(f.order_price) === rungs[[3, 4, 5][i]! - 1]!.price && f.order_type === ORDER_TYPE && f.ordered_shares === rungs[0]!.shares && f.order_time === orderTimeOf([3, 4, 5][i]!) && f.source === 'manual'),
    `the three typed fills now carry their rows' order identity (type, price, shares, time), and are still typed fills: ${JSON.stringify(stored)}`)
  c.ok(after.filter((f) => f.source === 'capture' && f.filledOn === today).length === 27, 'the 27 booked rows are capture fills dated today')
  const d1 = await detail()
  c.ok(d1.books.shares === 200 + 30 * rungs[0]!.shares, `the run holds ${d1.books.shares} sh: the opening buy and the 30 rungs`)

  // ---- call 9: a fourth screenshot of rungs 3 to 5 ------------------------------------------------------------------------------------------------
  const fourth = await upload(rungsOf(3, 5), 'vr-3-5')
  c.ok(fourth.waiting === 0 && fourth.dropped === 3 && fourth.possibleDuplicates === 0 && (await pendingOf()).length === 0 && (await fillsOf()).length === 31,
    `a fourth screenshot of rungs 3 to 5 leaves no row waiting and none marked: dropped against the stamped fills: ${JSON.stringify(fourth)}`)

  const closed = await call('PATCH', base, { status: 'closed' })
  c.ok(closed.status === 200, `the ${TICKER} run is closed -> 200`)
}
