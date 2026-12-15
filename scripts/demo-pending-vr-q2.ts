/**
 * DEMOX of the pending demo (Value Rebalancing): a buy day whose first screenshot was already booked through the press before the owner arrives.
 *   Screenshot 1 (rungs 1 to 14 of 2 shares, and a fill of 3 shares with no order read) was uploaded and confirmed by a press of the web's default ticks.
 *   A fill typed by the owner (no order price) sits near rung 17.
 *   Screenshot 2 (rungs 10 to 24 and a row of 4 shares) is waiting: rungs 10 to 14 are dropped at intake as the fills booked from screenshot 1.
 * The checks read the pending view of the run (`GET /api/vr/runs/:id/pending/view`) and the ticks the web's buttons make over it.
 */
import { matchScreenshots, openingTicks, pressBodies, tickId } from '../apps/web/src/components/pending/pendingTicks'
import type { ViewGroupWire } from '../apps/web/src/components/pending/pendingViewTypes'
import { check, describeGroup, kindsText, storyImage, upload, view, type Demo, type Made, type WireGroup } from './demo-pending-kit'
import type { VisionFill } from './e2e-ctx'

const TICKER = 'DEMOX'
const NAME = 'DEMOX: a day whose first screenshot is booked'
const BUY_TYPE = '매수/보통(지정가)'

const usd = (cents: number): string => (cents / 100).toFixed(2)
const rungCents = (i: number): number => 2000 - 10 * (i - 1)

export async function storyVrQ2(d: Demo): Promise<Made[]> {
  const day = d.P(2)
  const rung = (i: number): VisionFill => ({
    side: 'buy', ticker: TICKER, shares: 2, price: usd(rungCents(i)), date: day, orderType: BUY_TYPE,
    orderPrice: usd(rungCents(i)), orderedShares: 2, orderTime: `10:00:${String(i).padStart(2, '0')}`,
  })
  const rungs = (from: number, to: number): VisionFill[] => Array.from({ length: to - from + 1 }, (_, k) => rung(from + k))
  // a fill whose order was not read (no order type, ordered shares or time): it has no order identity
  const unidentified = (shares: number, price: string): VisionFill => ({ side: 'buy', ticker: TICKER, shares, price, date: day })

  const created = await d.req('POST', '/vr/runs', { name: NAME, ticker: TICKER, cashCents: 2_000_000 })
  check(created.status === 201, `POST /api/vr/runs ${TICKER} -> 201 (got ${created.status})`)
  const id = ((await created.json()) as { id: number }).id

  // screenshot 1, and the press of its default ticks (the owner confirmed it before he came back)
  const first = await upload(d, id, await storyImage('DEMOX shot 1: rungs 1 to 14', [...rungs(1, 14), unidentified(3, '17.22')]))
  check(first[0]?.outcome?.waiting === 15 && first[0].outcome.dropped === 0, `${TICKER}: screenshot 1 leaves its 15 rows waiting: ${JSON.stringify(first[0]?.outcome)}`)
  const groups1 = await view(d, `/vr/runs/${id}/pending/view`)
  const wire1 = groups1 as unknown as ViewGroupWire[]
  const bodies = pressBodies(wire1, openingTicks(wire1), new Map(), new Set())
  check(bodies.length === 1, `${TICKER}: the web builds one press body for screenshot 1`)
  const pressed = await d.req('POST', `/vr/runs/${id}/pending/confirm-checked`, bodies[0]!.body)
  const answer = (await pressed.json()) as { days: { status: string; booked: number }[] }
  check(pressed.status === 200 && answer.days.length === 1 && answer.days[0]!.status === 'done' && answer.days[0]!.booked >= 14, `${TICKER}: the press of screenshot 1 books it: ${JSON.stringify(answer)}`)

  // the fill the owner typed, then screenshot 2
  const typed = await d.req('POST', `/vr/runs/${id}/fills`, { side: 'buy', shares: 2, price: '18.37', filledOn: day })
  check(typed.status === 201, `${TICKER}: typed buy 2 sh @ 18.37 dated ${day} -> 201 (got ${typed.status})`)
  const y: VisionFill = { side: 'buy', ticker: TICKER, shares: 4, price: '17.25', date: day, orderType: BUY_TYPE, orderPrice: '17.25', orderedShares: 4, orderTime: '10:00:40' }
  const second = await upload(d, id, await storyImage('DEMOX shot 2: rungs 10 to 24', [...rungs(10, 24), y]))
  check(second[0]?.outcome?.waiting === 11 && second[0].outcome.dropped === 5, `${TICKER}: screenshot 2 leaves rungs 15 to 24 and one row waiting, drops rungs 10 to 14: ${JSON.stringify(second[0]?.outcome)}`)

  return [{ id, name: NAME, ticker: TICKER, label: 'VR X', look: `Pending tab: ${day} buys, screenshot 1 booked and screenshot 2 waiting (booked only 14 from-screenshot, new rungs 15 to 24)` }]
}

/** The view of DEMOX and what the web's buttons tick over it. */
export async function verifyVrQ2(d: Demo, made: Made[]): Promise<void> {
  const x = made.find((m) => m.ticker === TICKER)!
  const day = d.P(2)
  const groups = await view(d, `/vr/runs/${x.id}/pending/view`)
  for (const g of groups) for (const line of describeGroup(g)) console.log(line)
  check(groups.length === 1 && groups[0]!.key === `${day}:buy`, `${TICKER}: one group, the buy day ${day}: ${groups.map((g) => g.key).join()}`)
  const g = groups[0]!
  check(kindsText(g) === 'same 0, update 0, differs 2, booked-only 14, new 9' && g.shots.length === 1, `${TICKER}: the buy day shows ${kindsText(g)} from ${g.shots.length} screenshot`)

  // screenshot 1's fills: booked only, and only a hand tick may delete them
  const only = g.lines.filter((l) => l.kind === 'booked-only').map((l) => l.right!)
  check(only.length === 14 && only.every((r) => r.source === 'screenshot' && r.handOnly === 'from-screenshot' && r.orderPrice !== null), `${TICKER}: rungs 1 to 14 are booked only, each hand only from-screenshot`)
  check(only.map((r) => r.price).join() === Array.from({ length: 14 }, (_, k) => String((2000 - 10 * k) * 100)).join(), `${TICKER}: the 14 are the fills of 20.00 down to 18.70`)

  // rung 15 (18.60) is new: it did not pair with the fill of rung 14 (18.70), a different known order
  const rung15 = g.lines.find((l) => l.left?.orderPrice === '186000')!
  check(rung15.kind === 'new' && rung15.left!.handOnly === null && rung15.left!.tags.some((t) => t.t === 'mark' && t.explained === true), `${TICKER}: rung 15 (18.60) is a new row, tickable, its mark explained by the typed fill: it is not paired with rung 14's fill`)

  // the typed fill pairs with its nearest row and both boxes may be ticked; the unidentified screenshot fill pairs too but is hand only
  const typedPair = g.lines.find((l) => l.kind === 'differs' && l.right!.source === 'typed')!
  check(typedPair.left!.orderPrice === '184000' && typedPair.right!.price === '183700' && typedPair.left!.handOnly === null && typedPair.right!.handOnly === null && typedPair.right!.orderPrice === null,
    `${TICKER}: the typed 18.37 differs from rung 17 (18.40): both boxes can be ticked`)
  const shotPair = g.lines.find((l) => l.kind === 'differs' && l.right!.source === 'screenshot')!
  check(shotPair.left!.shares === 4 && shotPair.right!.price === '172200' && shotPair.right!.orderPrice === null && shotPair.right!.handOnly === 'from-screenshot' && shotPair.left!.handOnly === null,
    `${TICKER}: the fill of screenshot 1 whose order was not read (3 sh at 17.22) differs from the row of 4 sh at 17.25 and is hand only from-screenshot`)

  // what the web's buttons tick: the new rows and the typed pair, never a fill of screenshot 1
  const wire = groups as unknown as ViewGroupWire[]
  const opening = openingTicks(wire)
  check(opening.size === 9, `${TICKER}: the day opens with the 9 new rows ticked (${opening.size} boxes)`)
  const matched = matchScreenshots(wire, new Set())
  const expected = new Set([...g.lines.filter((l) => l.kind === 'new').map((l) => tickId(wire[0]!, l.left!.key)), tickId(wire[0]!, typedPair.left!.key), tickId(wire[0]!, typedPair.right!.key)])
  check(matched.size === 11 && [...matched].every((id) => expected.has(id)), `${TICKER}: Match screenshots ticks 11 boxes: the 9 new rows and the typed pair (replace), no fill of screenshot 1 and no delete but the typed fill`)
  const body = pressBodies(wire, matched, new Map(), new Set())[0]!.body.groups[0]!
  check(body.take.length === 10 && body.delete.length === 1 && body.delete[0] === typedPair.right!.key, `${TICKER}: the press of Match screenshots takes 10 rows and deletes only the typed fill (${JSON.stringify(body.delete)})`)
}
