/**
 * Run G of the demo seed: screenshot fills that wait on the Pending tab, one of every label the product knows, made through the real intake
 * (POST /api/captures with the run's id, the fake vision endpoint answering with the fills below), not inserted. The run is DEMOG:
 *   Tuesday    the first buy, typed by the owner: a settled day.
 *   Wednesday  the main row fills at the close (assumed). A screenshot of that fill arrives and waits as expected; then "Filled as assumed" books
 *              the day, so the row turns "already booked" (and shows as a possible duplicate: the list works that out against the booked fill).
 *   Friday     (the last finished day) the close is 0.50 under the main row and the high 0.20 over the take-profit: the main row and the take-profit
 *              fill, the ladder row does not. One screenshot holds: the main buy and the take-profit sell (as expected), a ladder buy (differs),
 *              a buy of an order the app never sent (not expected), the main buy read a second time at another price (a possible duplicate, marked
 *              at intake), a fill dated the day before the run began (no orders were sent that day) and a fill with no date read (it takes today,
 *              whose orders were sent this morning and have no close yet: not checked).
 *   Today      a second screenshot with the main and the average order of this morning, read a few cents under their prices, a fill read with no
 *              date and the ladder order of this morning: the main fill is corrected (its price), confirmed and kept, the average fill and the
 *              undated one are rejected; the ladder fill is left waiting, and its read is removed, as for a row stored before reads were recorded. The Vision review page lists the three decided fills (the undated one with no date read). A fill dated today counts from
 *              tomorrow's morning, so the plan of today does not change.
 */
import { prevTradingDay } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import { shownRows } from '../apps/server/test/ib-view-rows'
import type { VisionFill } from './e2e-ctx'
import {
  bookAssumed, check, closeStory, createRun, find, firstBuy, mainOnly, morningOf, openStory, playDay, price, prices, TICK, usdS, type Made, type Shared, type Story, type Wire,
} from './demo-seed-kit'

const DEMO_G = 'DEMOG'
const LABELS = { 'as-expected': 2, differs: 1, 'already-booked': 0, 'not-expected': 2, 'no-orders': 1, 'not-checked': 1 }

export async function storyG(s: Shared): Promise<Made> {
  const st = openStory(s, DEMO_G, 'G: screenshot fills waiting')
  const [tue, wed, fri] = [s.P(3), s.P(2), s.P(1)]
  await createRun(st, tue)
  await playDay(st, tue, firstBuy)
  await bookAssumed(st, tue)
  const wedOrders = await playDay(st, wed, mainOnly)
  const friOrders = await playDay(st, fri, (o) => prices(price(find(o, 'main')) - 50n * TICK, price(find(o, 'take-profit')) + 20n * TICK))
  const todayOrders = await morningOf(st, s.today)
  st.k.clock(s.today, '04:40')

  // Wednesday's screenshot, then the press that books the day.
  const wedMain = find(wedOrders, 'main')
  const wedRead: VisionFill = { side: 'buy', ticker: DEMO_G, shares: wedMain.shares, price: st.closes[wed]!, date: wed, orderPrice: usdS(wedMain.price!) }
  const first = await s.upload(st.id, 'demo-g-wednesday', [wedRead])
  check(JSON.stringify(first[0]?.outcome?.labels) === JSON.stringify({ ...zero(), 'as-expected': 1 }), `${DEMO_G}: the screenshot of ${wed} waits as expected`)
  const pressed = await st.k.send('POST', `/ib/runs/${st.id}/assumed`, { through: wed })
  const pressedBody: any = await pressed.json()
  check(pressed.status === 200 && pressedBody.days.length === 1 && pressedBody.days[0].date === wed && (pressedBody.orders === null || pressedBody.orders === 'differ'), `${DEMO_G}: "Filled as assumed" through ${wed} books the day`)

  // Friday's screenshot.
  const main = find(friOrders, 'main')
  const takeProfit = find(friOrders, 'take-profit')
  const ladder = find(friOrders, 'ladder')
  const close = st.closes[fri]!
  const read = (o: Wire, fillPrice: string, shares = o.shares): VisionFill => ({ side: o.side, ticker: DEMO_G, shares, price: fillPrice, date: fri, orderPrice: usdS(o.price!) })
  const rows: VisionFill[] = [
    read(main, close),
    read(takeProfit, usdS(takeProfit.price!)),
    read(ladder, usdS(ladder.price!)),
    { side: 'buy', ticker: DEMO_G, shares: 5, price: close, date: fri, orderPrice: '12.34' },
    read(main, usdS(parseUsd(close) + 1000n)),
    { side: 'buy', ticker: DEMO_G, shares: 1, price: '40.00', date: prevTradingDay(tue) },
    { side: 'buy', ticker: DEMO_G, shares: 3, price: '40.00' },
  ]
  check(!friOrders.some((o) => usdS(o.price!) === '12.34'), `${DEMO_G}: no order of ${fri} has the price 12.34`)
  const events = await s.upload(st.id, 'demo-g-friday', rows)
  const outcome = events[0]?.outcome
  check(events.length === 1 && events[0].type === 'ib-outcome' && outcome.waiting === 7 && outcome.dropped === 0 && outcome.possibleDuplicates === 1 && JSON.stringify(outcome.labels) === JSON.stringify(LABELS),
    `${DEMO_G}: the screenshot of ${fri} leaves 7 rows waiting, labelled ${JSON.stringify(outcome?.labels)}, one marked as a possible duplicate`)
  await keptScreenshot(st, todayOrders)
  closeStory(st)
  return {
    id: st.id, name: st.name, ticker: st.ticker, label: 'G',
    look: `Pending tab: 9 screenshot rows (as expected x2 with a take-profit, differs, not expected x2, no orders, not checked x2, already booked); the possible duplicates and the undated row are hand only (the press leaves them); Vision review: one kept screenshot, with a sibling of it still waiting`,
  }
}

/** The kept screenshot: through the real routes, as the owner does it on the Pending tab. */
async function keptScreenshot(st: Story, orders: Wire[]): Promise<void> {
  const [main, average, ladder] = [find(orders, 'main'), find(orders, 'average'), find(orders, 'ladder')]
  // Read 7 cents under each order's price; one share each, so the fills are not twins of the undated row (three shares at 40.00).
  const read = (o: Wire): VisionFill => ({ side: o.side, ticker: DEMO_G, shares: o.shares, price: usdS(price(o) - 7n * TICK), date: st.s.today, orderPrice: usdS(o.price!) })
  // A fill read with no date (two shares, so it is no twin of the other undated row) and the ladder order, read at its price, which stays waiting.
  const undated: VisionFill = { side: 'buy', ticker: DEMO_G, shares: 2, price: '39.00' }
  const events = await st.s.upload(st.id, 'demo-g-kept', [read(main), read(average), undated, { ...read(ladder), price: usdS(ladder.price!) }])
  const outcome = events[0]?.outcome
  check(events.length === 1 && outcome.waiting === 4 && outcome.dropped === 0 && outcome.possibleDuplicates === 0 && outcome.labels['not-checked'] === 4,
    `${DEMO_G}: the kept screenshot leaves 4 rows waiting, all for orders whose day has no close yet: ${JSON.stringify(events)}`)
  const rows: any[] = shownRows((await st.k.get(`/ib/runs/${st.id}/pending/view`)).groups)
  const [mainRow, averageRow, ladderRow] = [main, average, ladder].map((o) => rows.find((r) => r.orderPrice === o.price && r.filledOn === st.s.today))
  const undatedRow = rows.find((r) => r.dateRead === false && r.shares === 2)
  check(mainRow?.order?.kind === 'main' && averageRow?.order?.kind === 'average' && ladderRow?.order?.kind === 'ladder' && mainRow.edited === false && undatedRow !== undefined,
    `${DEMO_G}: the rows name the main, the average and the ladder order, and one fill has no date read`)
  const edit = { side: 'buy', shares: main.shares, price: usdS(price(main) - 12n * TICK), filledOn: st.s.today }
  check((await st.k.send('PUT', `/ib/runs/${st.id}/pending/${mainRow.id}`, edit)).status === 204, `${DEMO_G}: the price of the main row corrected to ${edit.price} -> 204`)
  const group = ((await st.k.get(`/ib/runs/${st.id}/pending/view`)) as { groups: { day: string; version: string; lines: { left: { key: string } | null }[] }[] }).groups
    .find((g) => g.lines.some((l) => l.left?.key === `L${mainRow.id}`))!
  const confirmed = await st.k.send('POST', `/ib/runs/${st.id}/pending/confirm-checked`, {
    groups: [{ day: group.day, version: group.version, take: [{ key: `L${mainRow.id}` }], delete: [], keep: [`L${mainRow.id}`] }], accept: null,
  })
  const confirmedBody = confirmed.status === 200 ? await confirmed.json() as { days: { status: string }[] } : null
  check(confirmed.status === 200 && confirmedBody?.days[0]?.status === 'done', `${DEMO_G}: the corrected main fill booked by a press with its keep tick -> done (got ${confirmed.status})`)
  const rejected = await st.k.send('POST', `/ib/runs/${st.id}/pending/${averageRow.id}/reject`, { keepImage: false })
  check(rejected.status === 204, `${DEMO_G}: the average fill rejected without keep -> 204 (got ${rejected.status})`)
  // The undated fill is rejected with keep, so that its record (no date read) stays on the Vision review page.
  const noDate = await st.k.send('POST', `/ib/runs/${st.id}/pending/${undatedRow.id}/reject`, { keepImage: true })
  check(noDate.status === 204, `${DEMO_G}: the fill with no date read rejected with keep -> 204 (got ${noDate.status})`)
  // The ladder row is left waiting, as a row stored before reads were recorded is: none of what was read is remembered (it has no read row).
  await st.s.db.$client.query("DELETE FROM capture_reads WHERE pending_strategy = 'ib' AND pending_id = ?", [ladderRow.id])
}

const zero = () => ({ 'as-expected': 0, differs: 0, 'already-booked': 0, 'not-expected': 0, 'no-orders': 0, 'not-checked': 0 })

/** Run G through the list route and the run detail: every label, the marks, the undated row and the counts. */
export async function verifyScreenshots(s: Shared, g: Made, get: (path: string) => Promise<any>, raw: (path: string) => Promise<Response>, listed: any): Promise<void> {
  const [wed, fri] = [s.P(2), s.P(1)]
  const d = await get(`/ib/runs/${g.id}`)
  const rows: any[] = shownRows((await get(`/ib/runs/${g.id}/pending/view`)).groups)
  const by = (label: string) => rows.filter((r) => r.label === label)
  const counts = Object.fromEntries(Object.keys(zero()).map((l) => [l, by(l).length]))
  check(rows.length === 9 && JSON.stringify(counts) === JSON.stringify({ 'as-expected': 2, differs: 1, 'already-booked': 1, 'not-expected': 2, 'no-orders': 1, 'not-checked': 2 }),
    `G: nine rows wait: ${JSON.stringify(counts)}`)
  check(rows.every((r) => r.hasImage === true), 'G: every row still has its screenshot')

  const asExpected = by('as-expected')
  check(asExpected.map((r) => r.order.kind).sort().join() === 'main,take-profit' && asExpected.every((r) => r.filledOn === fri && r.order.outcome === 'filled' && r.dupPrice === null),
    `G: the two as expected are for the main row and the take-profit order of ${fri}`)
  const differs = by('differs')[0]
  check(differs.order.kind === 'ladder' && differs.order.outcome === 'not-filled', 'G: the ladder fill differs: its order was assumed not filled')
  const [other, twin] = by('not-expected').sort((a, b) => a.id - b.id)
  check(other.order === null && other.orderPrice === '123400' && other.dupPrice === null, 'G: a fill of an order that was never sent is not expected, unmarked')
  const mainRow = asExpected.find((r) => r.order.kind === 'main')
  check(twin.dupPrice === mainRow.price && twin.orderPrice === mainRow.orderPrice && twin.price !== mainRow.price, "G: the main fill read twice is marked at intake, citing the first one's price")
  const none = by('no-orders')[0]
  check(none.order === null && none.filledOn < d.cycle.startDate && none.dateRead === true, 'G: a fill of the day before the run began has no orders')
  const undated = by('not-checked').find((r) => r.dateRead === false)
  check(undated.filledOn === s.today && by('not-checked').length === 2, `G: the fill with no date read took today (${s.today}); today's orders have no close yet: not checked`)
  const ladderToday = by('not-checked').find((r) => r.dateRead === true)
  check(ladderToday.order.kind === 'ladder' && ladderToday.filledOn === s.today && ladderToday.edited === false && ladderToday.hasImage === true,
    "G: the ladder fill of the kept screenshot still waits, never edited (its read was deleted, as for a row stored before reads were recorded)")
  const booked = by('already-booked')[0]
  check(booked.filledOn === wed && booked.order.kind === 'main' && booked.dupPrice !== null,
    `G: the fill of ${wed}, booked as assumed since, is already booked and marked as a possible duplicate`)
  // The main fill booked from the kept screenshot is a screenshot fill: it marks no other row (a mark comes from a fill the owner typed or the app assumed), so only the twin and the already booked row are marked.
  check(rows.filter((r) => r.dupPrice !== null).length === 2 && undated.dupPrice === null && ladderToday.dupPrice === null, 'G: two rows carry a mark: the twin and the already booked one; the undated one and the waiting ladder fill carry none, as a booked screenshot fill marks nothing')

  const [older] = (await s.db.$client.query(
    "SELECT id FROM ib_pending_fills p WHERE run_id = ? AND status = 'pending' AND NOT EXISTS (SELECT 1 FROM capture_reads r WHERE r.pending_strategy = 'ib' AND r.pending_id = p.id)", [g.id],
  )) as unknown as [{ id: number }[]]
  check(older.length === 1 && older[0]!.id === ladderToday.id, `G: one waiting row remembers nothing of the read, as a row stored before reads were recorded: the ladder fill #${ladderToday.id}`)

  const fills: any[] = await get(`/ib/runs/${g.id}/fills`)
  check(fills.length === 3 && fills.some((f) => f.filledOn === wed && f.source === 'assumed' && f.orderKind === 'main') && fills.some((f) => f.filledOn === s.today && f.source === 'capture' && f.orderKind === 'main'),
    `G: ${wed} is booked as assumed, ${s.P(3)} by typed fills, and today's main fill was confirmed from the kept screenshot`)
  check(d.waitingCount === 9 && d.pendingCount === 1 && d.plan.assumedDays.filter((x: any) => x.open).map((x: any) => x.date).join() === fri && d.sent === 'same' && listed.waitingCount === 9,
    `G: the run page counts 9 waiting and 1 open day (${fri}), the runs list 9; the orders sent are the plan's`)
  await verifyKept(s, g, get, raw)
}

/** The kept screenshot of run G through the Vision review route and the image route: both fills, and a picture that is served as it was uploaded. */
async function verifyKept(s: Shared, g: Made, get: (path: string) => Promise<any>, raw: (path: string) => Promise<Response>): Promise<void> {
  const { entries } = await get('/vision-reviews?strategy=ib')
  const entry = entries[0]
  check(entries.length === 1 && entry.runId === g.id && entry.ticker === DEMO_G && entry.fills.length === 3, `G: GET /api/vision-reviews?strategy=ib lists one screenshot, of run ${g.id}, with its three decided fills`)
  const [first, second] = entry.fills
  check(first.outcome === 'confirmed' && first.edited === true && first.detected.price !== first.final.price && first.final.filledOn === s.today,
    `G: the first fill is confirmed and edited (read ${first.detected.price}, booked ${first.final.price}, myriadths)`)
  check(second.outcome === 'rejected' && second.edited === false && second.final === null, 'G: the second fill is rejected, not edited')
  const third = entry.fills[2]
  check(third.outcome === 'rejected' && third.detected.filledOn === null && third.detected.shares === 2 && third.final === null, 'G: the third fill, read with no date, is rejected and its record has no date read')
  const image = await raw(`/captures/${entry.captureId}/image`)
  check(image.status === 200 && (image.headers.get('content-type') ?? '').startsWith('image/') && entry.mime === image.headers.get('content-type'), `G: the image route serves the kept screenshot (${image.headers.get('content-type')})`)
  const sent = Buffer.from(await image.arrayBuffer())
  check(sent.length === entry.byteLen && sent.length > 100_000 && sent[0] === 0xff && sent[1] === 0xd8, `G: it is a real picture (a JPEG of ${sent.length} bytes), not the bytes of a file name`)
}
