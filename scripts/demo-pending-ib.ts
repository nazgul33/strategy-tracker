/**
 * The Infinite Buying stories of the pending demo, made through the real routes, the 04:30 job and the capture pipeline (the demo seed's kit
 * and steps, scripts/demo-seed-kit.ts), and checked through the pending view and the press:
 *   DEMOK  four days of one run, each a decision of Confirm checked, oldest first:
 *            P(5)  flagged `no-close` (orders went out, the close is not stored): its boxes are hand only
 *            P(4)  assumed: a buy at the main row and a buy at the average row the close says filled (New ticks both), a take-profit it did not reach (hand only)
 *            P(2)  screenshot rows from two screenshots against a typed fill (`differs`) and a take-profit booked in part from the first screenshot (`update`)
 *            P(1)  assumed, and the close says nothing filled: "Nothing filled" is ticked by New
 *          Pressing P(4) alone is refused, oldest first: the flagged P(5) is not settled. P(3) is a quiet day with no assumed order: the view does not show it.
 *   DEMOL  two presses that ask first: P(2)'s row sells every share (the cycle-end ask) and P(4)'s typed buy deleted would lose the early
 *          take-profit of P(1) (the early-loss ask). See scripts/demo-pending-ib-asks.ts.
 * The days of DEMOK are days the view shows (`assumedDaysOf`: the flagged ones, the open ones, the trading day before the order day, the day not counted
 * yet). A day that nothing filled on is shown only as the trading day before the order day, so the "Nothing filled" day is P(1), not P(3).
 */
import { check, describeGroup, kindsText, view, type Demo, type Made, type WireGroup } from './demo-pending-kit'
import { openStory, press, pressGroup, quiet, readOf, sharedOf, shot, startRun, stateOf, waitingRows, type Ticks } from './demo-pending-ib-kit'
import { storyAsks, verifyAsks } from './demo-pending-ib-asks'
import { bookAssumed, closeStory, find, firstBuy, playDay, price, prices, TICK, usdS } from './demo-seed-kit'

const TICKER = 'DEMOK'
const NAME = 'DEMOK: four decisions, oldest first'

export async function storyIb(d: Demo): Promise<Made[]> {
  return [await storyK(d), ...(await storyAsks(d))]
}

async function storyK(d: Demo): Promise<Made> {
  const s = sharedOf(d)
  const st = openStory(s, TICKER, NAME)
  const [d6, d5, d4, d3, d2, d1] = [6, 5, 4, 3, 2, 1].map(d.P)
  // P(6): the first buy, typed by the owner, so that the run holds 3 shares whatever the unsettled days say. P(5): nothing fills, and its close is
  // deleted below. P(4): the main row and the average row fill at the close (40.00); the take-profit is far over the high. P(3): nothing fills.
  // P(2): the main row fills at the close and the take-profit is reached. P(1): nothing fills, and its close is stored.
  await startRun(st, d6, 300_000)
  await playDay(st, d6, firstBuy)
  await bookAssumed(st, d6)
  await playDay(st, d5, quiet)
  await playDay(st, d4, () => ({ close: '40.00', high: '40.40' }))
  await playDay(st, d3, quiet)
  const orders2 = await playDay(st, d2, (o) => prices(price(find(o, 'main')) - 50n * TICK, price(find(o, 'take-profit')) + 20n * TICK))
  await playDay(st, d1, quiet)
  closeStory(st)
  // Only now: nothing after the jobs reads P(5)'s close. Orders went out on it and its close is not stored, as for a day the provider never answered.
  // No other day leans on what P(5) would have filled: nothing filled on it.
  await d.db.$client.query('DELETE FROM price_history WHERE ticker = ? AND trade_date = ?', [TICKER, d5])

  // P(2): the first screenshot reads the take-profit in part and the main row; the part is booked by a press of that row alone, so it is booked with its order
  // price. The owner types the main fill at a price the screenshot does not read. A second screenshot then reads the whole take-profit.
  const main = find(orders2, 'main')
  const tp = find(orders2, 'take-profit')
  if (tp.shares < 2) throw new Error(`the take-profit of ${d2} has ${tp.shares} share(s): it cannot be booked in part`)
  const part = Math.floor(tp.shares / 2)
  const tpPrice = usdS(tp.price!)
  const close2 = st.closes[d2]!
  await shot(d, st.id, `${TICKER} ${d2}: first screenshot (take-profit in part, main row)`, [readOf(TICKER, tp, d2, tpPrice, part), readOf(TICKER, main, d2, close2)])
  const row = (await waitingRows(d, st.id)).find((r) => r.side === 'sell' && r.filledOn === d2)
  const pressed = await press(d, st.id, [pressGroup(groupOf(await view(d, `/ib/runs/${st.id}/pending/view`), d2), { take: [`L${row.id}`] })])
  check(pressed.days[0]?.status === 'done' && pressed.days[0].booked === 1, `${TICKER}: the take-profit row (${part} of ${tp.shares} sh) booked by a press of that row alone -> done (got ${JSON.stringify(pressed.days[0])})`)
  const typedPrice = usdS(BigInt(Math.round(Number(close2) * 10_000)) + 7n * TICK)
  const typed = await d.req('POST', `/ib/runs/${st.id}/fills`, { side: 'buy', shares: main.shares, price: typedPrice, filledOn: d2 })
  check(typed.status === 201, `${TICKER}: typed buy ${main.shares} sh @ ${typedPrice} dated ${d2} -> 201 (got ${typed.status})`)
  await shot(d, st.id, `${TICKER} ${d2}: second screenshot (the whole take-profit)`, [readOf(TICKER, tp, d2, tpPrice)])

  return { id: st.id, name: st.name, ticker: TICKER, label: 'IB K', look: `Pending tab: ${d5} flagged (hand only), ${d4} assumed (New ticks 2 of 3), ${d2} screenshot rows (differs 1, update 1, 2 screenshots), ${d1} assumed (New ticks Nothing filled); pressing ${d4} alone is refused, oldest first` }
}

const groupOf = (groups: WireGroup[], day: string): WireGroup => {
  const g = groups.find((x) => x.day === day)
  if (!g) throw new Error(`no group of ${day} among: ${groups.map((x) => x.key).join(', ')}`)
  return g
}

/** The pending view of DEMOK as the story is built for it, then what the presses of DEMOK and DEMOL answer. */
export async function verifyIb(d: Demo, made: Made[]): Promise<void> {
  const k = made.find((m) => m.ticker === TICKER)!
  const [d5, d4, d2, d1] = [d.P(5), d.P(4), d.P(2), d.P(1)]
  const groups = await view(d, `/ib/runs/${k.id}/pending/view`)
  for (const g of groups) for (const line of describeGroup(g)) console.log(line)
  check(groups.map((g) => g.day).join() === [d5, d4, d2, d1].join(), `${TICKER}: the view holds the days ${d5}, ${d4}, ${d2} and ${d1}, oldest first: ${groups.map((g) => g.key).join()}`)
  const lefts = (g: WireGroup) => g.lines.map((l) => l.left!)

  const flagged = groupOf(groups, d5)
  check(flagged.assumed?.flag === 'no-close' && flagged.assumed.close === null && lefts(flagged).length > 0 && lefts(flagged).every((l) => l.key.startsWith('A') && l.handOnly === 'not-judged') && flagged.assumed.nothing.handOnly === 'not-judged' && !flagged.assumed.nothing.byNew,
    `${TICKER}: ${d5} is flagged no-close: its ${lefts(flagged).length} order box(es) and its Nothing filled are hand only`)

  const day4 = groupOf(groups, d4)
  const by4 = lefts(day4).filter((l) => l.handOnly === null && l.disabled === null)
  check(day4.assumed?.flag === null && day4.lines.length === 3 && lefts(day4).every((l) => l.key.startsWith('A')) && by4.length === 2 && !day4.assumed.nothing.byNew,
    `${TICKER}: ${d4} has three assumed lines, two a button ticks (${by4.map((l) => `${l.side} ${l.shares} @ ${usdS(l.price!)}`).join(', ')}), and Nothing filled is not ticked by New`)
  const tp4 = lefts(day4).find((l) => l.handOnly !== null)!
  check(tp4.side === 'sell' && tp4.handOnly === 'not-judged' && by4.every((l) => l.side === 'buy' && l.tags.some((t) => t.t === 'assumed' && t.outcome === 'filled' && t.closeSays === 'close-le-limit')),
    `${TICKER}: the two ticked lines are LOC buys the close says filled; the take-profit sell is hand only`)

  const day2 = groupOf(groups, d2)
  check(kindsText(day2) === 'same 0, update 1, differs 1, booked-only 0, new 0' && day2.shots.length === 2 && day2.assumed === null,
    `${TICKER}: ${d2} shows ${kindsText(day2)} from ${day2.shots.length} screenshots`)
  const update = day2.lines.find((l) => l.kind === 'update')!
  const differs = day2.lines.find((l) => l.kind === 'differs')!
  check(update.left!.side === 'sell' && update.left!.tags.some((t) => t.t === 'ib-label') && Array.isArray(update.note?.shares) && (update.note!.shares as number[])[0] < (update.note!.shares as number[])[1] && update.right!.source === 'screenshot',
    `${TICKER}: the take-profit row is read for ${(update.note?.shares as number[])?.[1]} sh against the ${(update.note?.shares as number[])?.[0]} sh booked from the first screenshot`)
  check(differs.left!.side === 'buy' && differs.right!.source === 'typed' && differs.left!.tags.some((t) => t.t === 'ib-label') && differs.left!.price !== differs.right!.price,
    `${TICKER}: the main row differs from the typed buy of the day (${usdS(differs.left!.price!)} read, ${usdS(differs.right!.price!)} typed)`)
  // the typed buy has no order price, the same price the mark cites and the row's own shares, so the view explains the mark (decision 14):
  // the note stays, the row is no longer hand only and "Differs" ticks the pair
  check(differs.left!.handOnly === null && differs.left!.disabled === null && differs.left!.tags.some((t) => t.t === 'mark' && t.price === differs.right!.price && t.explained === true) && differs.right!.orderPrice === null && differs.left!.shares === differs.right!.shares,
    `${TICKER}: the mark of the main row cites the typed buy's price (${usdS(differs.right!.price!)}, no order price, the row's own ${differs.left!.shares} sh): explained, the note stays and the row is not hand only`)

  const day1 = groupOf(groups, d1)
  check(day1.assumed?.flag === null && day1.assumed.close !== null && day1.assumed.nothing.byNew && day1.assumed.nothing.handOnly === null && lefts(day1).length > 0 && lefts(day1).every((l) => l.handOnly === 'not-judged'),
    `${TICKER}: ${d1} says nothing filled: "Nothing filled" is ticked by New and each of its ${lefts(day1).length} orders is hand only`)

  // The press the web would send for P(4) alone, with the ticks New puts (the two buys): refused because the flagged P(5) is older and unsettled.
  const before = await stateOf(d, k.id)
  const ticks: Ticks = { settle: by4.map((l) => Number(l.key.slice(1))) }
  const refused = await press(d, k.id, [pressGroup(day4, ticks)])
  const r0 = refused.days[0]
  check(refused.ask === null && r0?.status === 'refused' && r0.error === 'ib-settle-oldest-first' && r0.refused[0]?.on === d5 && r0.refused.slice(1).every((x: any) => x.error === 'pending-day-held') && refused.resent !== true,
    `${TICKER}: pressing ${d4} alone is refused ib-settle-oldest-first, on ${d5}: ${JSON.stringify(r0?.refused)}`)
  check((await stateOf(d, k.id)) === before && JSON.stringify(await view(d, `/ib/runs/${k.id}/pending/view`)) === JSON.stringify(groups), `${TICKER}: the refused press wrote nothing and the view is as it was`)

  await verifyAsks(d, made)
}
