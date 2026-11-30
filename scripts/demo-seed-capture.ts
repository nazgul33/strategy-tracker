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
 */
import { prevTradingDay } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import type { VisionFill } from './e2e-ctx'
import {
  bookAssumed, check, closeStory, createRun, find, firstBuy, mainOnly, morningOf, openStory, playDay, price, prices, TICK, usdS, type Made, type Shared, type Wire,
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
  await morningOf(st, s.today)
  st.k.clock(s.today, '04:40')

  // Wednesday's screenshot, then the press that books the day.
  const wedMain = find(wedOrders, 'main')
  const wedRead: VisionFill = { side: 'buy', ticker: DEMO_G, shares: wedMain.shares, price: st.closes[wed]!, date: wed, orderPrice: usdS(wedMain.price!) }
  const first = await s.upload(st.id, 'demo-g-wednesday', [wedRead])
  check(JSON.stringify(first[0]?.outcome?.labels) === JSON.stringify({ ...zero(), 'as-expected': 1 }), `${DEMO_G}: the screenshot of ${wed} waits as expected`)
  const pressed = await st.k.send('POST', `/ib/runs/${st.id}/assumed`, { through: wed })
  const pressedBody: any = await pressed.json()
  check(pressed.status === 200 && pressedBody.days.length === 1 && pressedBody.days[0].date === wed && pressedBody.resent === false, `${DEMO_G}: "Filled as assumed" through ${wed} books the day`)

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
    { side: 'buy', ticker: DEMO_G, shares: 1, price: '40.00' },
  ]
  check(!friOrders.some((o) => usdS(o.price!) === '12.34'), `${DEMO_G}: no order of ${fri} has the price 12.34`)
  const events = await s.upload(st.id, 'demo-g-friday', rows)
  const outcome = events[0]?.outcome
  check(events.length === 1 && events[0].type === 'ib-outcome' && outcome.waiting === 7 && outcome.dropped === 0 && outcome.possibleDuplicates === 1 && JSON.stringify(outcome.labels) === JSON.stringify(LABELS),
    `${DEMO_G}: the screenshot of ${fri} leaves 7 rows waiting, labelled ${JSON.stringify(outcome?.labels)}, one marked as a possible duplicate`)
  closeStory(st)
  return {
    id: st.id, name: st.name, ticker: st.ticker, label: 'G',
    look: `Pending tab: 8 screenshot rows (as expected x2 with a take-profit, differs, not expected x2, no orders, not checked, already booked); the possible duplicates and the undated row stay out of Confirm all`,
  }
}

const zero = () => ({ 'as-expected': 0, differs: 0, 'already-booked': 0, 'not-expected': 0, 'no-orders': 0, 'not-checked': 0 })

/** Run G through the list route and the run detail: every label, the marks, the undated row and the counts. */
export async function verifyScreenshots(s: Shared, g: Made, get: (path: string) => Promise<any>, listed: any): Promise<void> {
  const [wed, fri] = [s.P(2), s.P(1)]
  const d = await get(`/ib/runs/${g.id}`)
  const rows: any[] = await get(`/ib/runs/${g.id}/pending`)
  const by = (label: string) => rows.filter((r) => r.label === label)
  const counts = Object.fromEntries(Object.keys(zero()).map((l) => [l, by(l).length]))
  check(rows.length === 8 && JSON.stringify(counts) === JSON.stringify({ 'as-expected': 2, differs: 1, 'already-booked': 1, 'not-expected': 2, 'no-orders': 1, 'not-checked': 1 }),
    `G: eight rows wait: ${JSON.stringify(counts)}`)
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
  const undated = by('not-checked')[0]
  check(undated.dateRead === false && undated.filledOn === s.today, `G: the fill with no date read took today (${s.today}); today's orders have no close yet: not checked`)
  const booked = by('already-booked')[0]
  check(booked.filledOn === wed && booked.order.kind === 'main' && booked.dupPrice !== null,
    `G: the fill of ${wed}, booked as assumed since, is already booked and marked as a possible duplicate`)
  check(rows.filter((r) => r.dupPrice !== null).length === 2, 'G: two rows carry a mark: the twin and the already booked one')

  const fills: any[] = await get(`/ib/runs/${g.id}/fills`)
  check(fills.length === 2 && fills.some((f) => f.filledOn === wed && f.source === 'assumed' && f.orderKind === 'main'), `G: ${wed} is booked as assumed, ${s.P(3)} by typed fills`)
  check(d.waitingCount === 8 && d.pendingCount === 1 && d.plan.assumedDays.filter((x: any) => x.open).map((x: any) => x.date).join() === fri && d.sent === 'same' && listed.waitingCount === 8,
    `G: the run page counts 8 waiting and 1 open day (${fri}), the runs list 8; the orders sent are the plan's`)
}
