/**
 * The Value Rebalancing stories of the pending demo, made through the real routes and the capture pipeline:
 *   DEMOV  a buy day of 30 rungs (rung i: a limit buy of 2 shares at 20.00 - 0.10 x (i - 1), its own order time) read from three screenshots
 *          (rungs 1-14, 10-24 and 20-30, so the overlaps are dropped at intake), against what the owner booked before: three fills of a first
 *          screenshot booked one by one through Confirm checked (rung 22 with 1 of its 2 shares, rung 25, rung 6, which a later screenshot reads with a misread order
 *          price), and typed fills with no order price (rungs 3, 4 and 5, a fill
 *          beside rung 13, a fill between rungs 4 and 5 that no line can reach without crossing, and a fill of the day before that a row repeats);
 *          a sell day of five rows, one of them the same order as a fill a first screenshot booked, read later at another price
 *   DEMOW  a second run with one waiting row, so the Pending page shows two run heads
 * The checks read the pending view of each run (`GET /api/vr/runs/:id/pending/view`).
 */
import { check, describeGroup, kindsText, storyImage, upload, view, type Demo, type Made, type WireGroup, type WireLine } from './demo-pending-kit'
import { categoryBoxes, matchScreenshots, openingTicks, tickId } from '../apps/web/src/components/pending/pendingTicks'
import type { ViewGroupWire } from '../apps/web/src/components/pending/pendingViewTypes'
import type { VisionFill } from './e2e-ctx'
import { pressVrRows, shownOf } from './e2e-vr-press'

const TICKER = 'DEMOV'
const OTHER = 'DEMOW'
const BUY_TYPE = '매수/보통(지정가)'
const SELL_TYPE = '매도/보통(지정가)'
/** The order price a last screenshot misreads for rung 6 (its price is 19.50): the same fill a first screenshot booked, read as another order. */
const MISREAD_ORDER = '19.55'

const usd = (cents: number): string => (cents / 100).toFixed(2)
/** The order price of rung `i`, in cents. */
const rungCents = (i: number): number => 2000 - 10 * (i - 1)
/** The order time of rung `i`: its own second. */
const rungTime = (i: number): string => `10:00:${String(i).padStart(2, '0')}`

/** The shares of every rung: the real ladder's 2. */
const ordered = (_i: number): number => 2

interface RungOpts { shares?: number; price?: number; fee?: string; orderPrice?: string }

export async function storyVr(d: Demo): Promise<Made[]> {
  const buyDay = d.P(2)
  const sellDay = d.P(1)
  const rung = (i: number, o: RungOpts = {}): VisionFill => ({
    side: 'buy', ticker: TICKER, shares: o.shares ?? ordered(i), price: usd(o.price ?? rungCents(i)), date: buyDay, orderType: BUY_TYPE,
    orderPrice: o.orderPrice ?? usd(rungCents(i)), orderedShares: ordered(i), orderTime: rungTime(i), ...(o.fee ? { fee: o.fee } : {}),
  })
  const rungs = (from: number, to: number): VisionFill[] => Array.from({ length: to - from + 1 }, (_, k) => rung(from + k))
  const sell = (i: number, price: number): VisionFill => ({
    side: 'sell', ticker: TICKER, shares: 2, price: usd(price), date: sellDay, orderType: SELL_TYPE,
    orderPrice: usd(2200 + 10 * i), orderedShares: 2, orderTime: `10:10:${String(i + 1).padStart(2, '0')}`,
  })

  const post = async (path: string, body: unknown, status: number, label: string): Promise<any> => {
    const res = await d.req('POST', path, body)
    check(res.status === status, `${label} -> ${status} (got ${res.status})`)
    return status === 204 ? null : res.json()
  }
  const createRun = async (name: string, ticker: string): Promise<number> => {
    const body = await post('/vr/runs', { name, ticker, cashCents: 2_000_000 }, 201, `POST /api/vr/runs ${ticker}`)
    return body.id
  }
  const typed = async (id: number, side: 'buy' | 'sell', shares: number, price: string, day: string, orderPrice?: string): Promise<void> => {
    await post(`/vr/runs/${id}/fills`, { side, shares, price, filledOn: day, ...(orderPrice ? { orderPrice } : {}) }, 201, `typed ${side} ${shares} sh @ ${price} on ${day}`)
  }
  const waiting = (id: number): Promise<any[]> => shownOf(d.req, id)
  const rowOf = async (id: number, side: string, day: string, orderCents: number): Promise<any> => {
    const row = (await waiting(id)).find((r) => r.side === side && r.filledOn === day && r.orderPrice === String(orderCents * 100))
    if (!row) throw new Error(`no waiting ${side} row of ${day} with the order price ${usd(orderCents)}`)
    return row
  }
  // a first screenshot's row booked one by one through Confirm checked
  const confirmOne = async (id: number, row: any, label: string): Promise<void> => {
    const res = await pressVrRows(d.req, id, [row.id])
    const days: { status: string }[] = (await res.json()).days
    check(res.status === 200 && days.length === 1 && days[0]!.status === 'done', `book ${label} -> 200, day done (got ${res.status} ${JSON.stringify(days)})`)
  }

  // ---- DEMOV --------------------------------------------------------------------------------------------------------------------------
  const v = await createRun('DEMOV: 30 rungs and a sell day', TICKER)
  await typed(v, 'buy', 100, '19.00', d.P(4)) // the shares the sells come from

  // shot 0: rung 22 with 1 of its 2 shares, rung 25 with a fee and rung 6, confirmed one by one
  const shot0 = await upload(d, v, await storyImage('Shot 0: three fills booked first', [rung(22, { shares: 1 }), rung(25, { fee: '0.39' }), rung(6)]))
  check(shot0[0]?.outcome?.waiting === 3 && shot0[0].outcome.dropped === 0, `${TICKER}: shot 0 leaves rungs 22, 25 and 6 waiting`)
  await confirmOne(v, await rowOf(v, 'buy', buyDay, rungCents(22)), 'rung 22 (1 of 2 shares)')
  await confirmOne(v, await rowOf(v, 'buy', buyDay, rungCents(25)), 'rung 25 (fee 0.39)')
  await confirmOne(v, await rowOf(v, 'buy', buyDay, rungCents(6)), 'rung 6')

  // the owner's typed fills, with no order price: rungs 3, 4 and 5 as the screenshot will read them, one near rung 13, one no row can be paired
  // with, and one of the day before, at the price and shares of a row the last screenshot reads (with its order price, which the near-day mark needs)
  for (const i of [3, 4, 5]) await typed(v, 'buy', 2, usd(rungCents(i)), buyDay)
  await typed(v, 'buy', 2, '18.77', buyDay)
  await typed(v, 'buy', 1, '19.65', buyDay)
  await typed(v, 'buy', 3, '18.45', d.P(3), '18.45')

  // the three screenshots of the buy day
  const nearDay: VisionFill = { side: 'buy', ticker: TICKER, shares: 3, price: '18.45', date: buyDay, orderType: BUY_TYPE, orderPrice: '18.45', orderedShares: 3, orderTime: '10:05:00' }
  const noDate: VisionFill = { side: 'buy', ticker: TICKER, shares: 1, price: '16.50', orderType: BUY_TYPE, orderPrice: '16.50', orderedShares: 1, orderTime: '10:06:00' }
  const shot1 = await upload(d, v, await storyImage('Shot 1: rungs 1 to 14', [...rungs(1, 5), rung(6, { orderPrice: MISREAD_ORDER }), ...rungs(7, 14)]))
  const shot2 = await upload(d, v, await storyImage('Shot 2: rungs 10 to 24', rungs(10, 24)))
  const shot3 = await upload(d, v, await storyImage('Shot 3: rungs 20 to 30', [...rungs(20, 24), rung(25, { price: 1759, fee: '0.41' }), ...rungs(26, 30), nearDay, noDate]))
  check(shot1[0]?.outcome?.waiting === 14 && shot1[0].outcome.dropped === 0, `${TICKER}: shot 1 leaves rungs 1 to 14 waiting: ${JSON.stringify(shot1[0]?.outcome)}`)
  check(shot2[0]?.outcome?.waiting === 10 && shot2[0].outcome.dropped === 5, `${TICKER}: shot 2 leaves rungs 15 to 24 waiting (rung 22 with its 2 shares), drops the five rungs of 10 to 14: ${JSON.stringify(shot2[0]?.outcome)}`)
  check(shot3[0]?.outcome?.waiting === 8 && shot3[0].outcome.dropped === 5, `${TICKER}: shot 3 leaves rungs 25 to 30, the near-day row and the undated row waiting, drops the five rungs of 20 to 24: ${JSON.stringify(shot3[0]?.outcome)}`)
  // rung 25 was read a cent under its fill price to come in as the same order read again; the owner puts the price right, so that only its fee differs
  const row25 = await rowOf(v, 'buy', buyDay, rungCents(25))
  const edit = await d.req('PUT', `/vr/runs/${v}/pending/${row25.id}`, { side: 'buy', shares: 2, price: usd(rungCents(25)), fee: '0.41', filledOn: buyDay, orderPrice: usd(rungCents(25)) })
  check(edit.status === 204, `${TICKER}: rung 25's price put right (a fee of 0.41 against the booked 0.39) -> 204 (got ${edit.status})`)

  // the sell day: one order booked from a first screenshot, then a screenshot of five rows with it read at another price
  const shotS0 = await upload(d, v, await storyImage('Sell day: the first screenshot', [sell(2, 2220)]))
  check(shotS0[0]?.outcome?.waiting === 1, `${TICKER}: the first sell screenshot leaves one row waiting`)
  await confirmOne(v, await rowOf(v, 'sell', sellDay, 2220), 'the sell of 22.20')
  const shotS1 = await upload(d, v, await storyImage('Sell day: five rows', [sell(0, 2200), sell(1, 2210), sell(2, 2225), sell(3, 2230), sell(4, 2240)]))
  check(shotS1[0]?.outcome?.waiting === 5 && shotS1[0].outcome.dropped === 0, `${TICKER}: the five sell rows wait, the order booked before among them: ${JSON.stringify(shotS1[0]?.outcome)}`)

  // ---- DEMOW --------------------------------------------------------------------------------------------------------------------------
  const w = await createRun('DEMOW: one waiting row', OTHER)
  const one = await upload(d, w, await storyImage('DEMOW: a single fill', [{ side: 'buy', ticker: OTHER, shares: 3, price: '12.30', date: sellDay, orderType: BUY_TYPE, orderPrice: '12.30', orderedShares: 3, orderTime: '10:20:00' }]))
  check(one[0]?.outcome?.waiting === 1, `${OTHER}: one row waits`)

  return [
    { id: v, name: 'DEMOV: 30 rungs and a sell day', ticker: TICKER, label: 'VR V', look: `Pending tab: ${buyDay} buys (same 3, update 2, differs 1, booked only 2, new 26; 3 screenshots; New ticks 23; the near-day, undated and misread-order rows hand only) and ${sellDay} sells (update 1, new 4)` },
    { id: w, name: 'DEMOW: one waiting row', ticker: OTHER, label: 'VR W', look: `Pending page: a second run head with one row of ${sellDay}` },
  ]
}

const left = (l: WireLine) => l.left!
const groupOf = (groups: WireGroup[], day: string, side: string): WireGroup => {
  const g = groups.find((x) => x.day === day && x.side === side)
  if (!g) throw new Error(`no ${side} group of ${day} among: ${groups.map((x) => x.key).join(', ')}`)
  return g
}

/** The pending views of the two runs: the kinds each group should show, the hand-only rows and the pairs the story is built for. */
export async function verifyVr(d: Demo, made: Made[]): Promise<void> {
  const [v, w] = [made.find((m) => m.ticker === TICKER)!, made.find((m) => m.ticker === OTHER)!]
  const buyDay = d.P(2), sellDay = d.P(1)
  const groups = await view(d, `/vr/runs/${v.id}/pending/view`)
  check(groups.map((g) => g.key).join() === `${buyDay}:buy,${sellDay}:sell`, `${TICKER}: the view holds the buy day ${buyDay}, then the sell day ${sellDay}: ${groups.map((g) => g.key).join()}`)

  const buys = groupOf(groups, buyDay, 'buy')
  for (const g of groups) for (const line of describeGroup(g)) console.log(line)
  check(kindsText(buys) === 'same 3, update 2, differs 1, booked-only 2, new 26', `${TICKER}: the buy day shows ${kindsText(buys)}`)
  check(buys.shots.length === 3, `${TICKER}: the buy day has 3 screenshots (${buys.shots.map((s) => s.rows).join(', ')} rows)`)
  const kind = (k: string) => buys.lines.filter((l) => l.kind === k)
  check(kind('same').map((l) => left(l).price).sort().join() === '196000,197000,198000' && kind('same').every((l) => l.right!.source === 'typed' && l.left!.disabled === 'same'),
    `${TICKER}: rungs 3, 4 and 5 are the same as the typed fills, greyed`)
  check(kind('update').map((l) => left(l).orderPrice).sort().join() === '176000,179000', `${TICKER}: rungs 22 and 25 update their booked fills`)
  const rung22 = kind('update').find((l) => left(l).orderPrice === '179000')!
  const rung25 = kind('update').find((l) => left(l).orderPrice === '176000')!
  check(rung22.left!.shares === 2 && rung22.right!.shares === 1, `${TICKER}: rung 22 now has 2 shares against the 1 booked`)
  check(rung25.left!.fee === 41 && rung25.right!.fee === 39 && rung25.left!.price === rung25.right!.price, `${TICKER}: rung 25 has the same price and shares, a fee of 0.41 against the booked 0.39`)
  const differs = kind('differs')[0]!
  check(left(differs).orderPrice === '188000' && differs.right!.price === '187700' && differs.right!.source === 'typed', `${TICKER}: rung 13 (18.80) differs from the typed 18.77`)
  const explained = (l: WireLine): boolean => l.left!.tags.some((t) => t.t === 'mark' && t.kind === 'booked' && t.explained === true)
  check(explained(differs) && differs.left!.handOnly === null, `${TICKER}: the 18.80 row of 2 shares beside the typed fills of 2 shares carries an explained mark and is not hand only`)
  const typedOnly = kind('booked-only').find((l) => l.right!.price === '196500')!
  check(typedOnly.right!.shares === 1 && typedOnly.right!.source === 'typed' && typedOnly.right!.handOnly === null, `${TICKER}: the typed 19.65 x 1 is booked only: every pairing of it crosses a drawn line`)
  const misread = buys.lines.find((l) => l.kind === 'new' && l.left!.orderPrice === '195500')!
  const shotFill = kind('booked-only').find((l) => l.right!.price === '195000')!
  check(misread.left!.price === '195000' && misread.left!.handOnly === 'marked' && !explained(misread) && shotFill.right!.source === 'screenshot' && shotFill.right!.handOnly === 'from-screenshot',
    `${TICKER}: rung 6 read again with a misread order price (19.55 for 19.50) is a new row, hand only, whose mark cites a screenshot fill, not a typed one; that fill is booked only and hand only from-screenshot`)
  const near = buys.lines.find((l) => l.left?.tags.some((t) => t.t === 'mark' && t.kind === 'near-day'))
  check(near !== undefined && near.kind === 'new' && near.left!.handOnly === 'marked' && !explained(near), `${TICKER}: the row that repeats the typed fill of the day before is marked near-day and hand only`)
  const undated = buys.lines.find((l) => l.left?.tags.some((t) => t.t === 'undated'))
  check(undated !== undefined && undated.left!.handOnly === 'undated', `${TICKER}: the row with no date read is hand only`)
  const tickable = buys.lines.filter((l) => l.kind === 'new' && l.left!.handOnly === null && l.left!.disabled === null)
  check(tickable.length === 23 && tickable.every((l) => l.left!.shares === 2 && explained(l)),
    `${TICKER}: the 23 new rungs of 2 shares (the 26 new lines less the near-day row, the undated row and the misread row) can be ticked by a button, each with an explained mark, got ${tickable.length}`)

  // what the web's buttons tick on this day: New ticks exactly those rungs, the group opens with New and Updates, Match screenshots takes the pairs and no screenshot fill
  const wire = groups as unknown as ViewGroupWire[]
  const buyWire = wire.find((g) => g.key === buys.key)!
  const scope = { groupKey: buys.key }
  check(categoryBoxes(wire, 'new', scope).length === 23, `${TICKER}: the New button ticks exactly 23 boxes of the buy day`)
  const opening = openingTicks(wire, scope)
  check(opening.size === 23 + 2 * 2, `${TICKER}: the buy day opens with the 23 new rungs and the 2 updates (both boxes each) ticked: ${opening.size} boxes`)
  const matched = matchScreenshots(wire, new Set(), scope)
  check(!matched.has(tickId(buyWire, shotFill.right!.key)) && matched.has(tickId(buyWire, differs.left!.key)) && matched.has(tickId(buyWire, differs.right!.key)),
    `${TICKER}: Match screenshots does not tick the fill a screenshot booked and does tick the typed 18.77 pair`)

  const sells = groupOf(groups, sellDay, 'sell')
  const sellKinds = kindsText(sells)
  check(sellKinds === 'same 0, update 1, differs 0, booked-only 0, new 4', `${TICKER}: the sell day shows ${sellKinds}`)
  const upd = sells.lines.find((l) => l.kind === 'update')!
  check(upd.left!.price === '222500' && upd.right!.price === '222000' && upd.left!.orderPrice === upd.right!.orderPrice, `${TICKER}: the sell of 22.20 is read at 22.25 against the booked 22.20`)

  const other = await view(d, `/vr/runs/${w.id}/pending/view`)
  check(other.length === 1 && other[0]!.lines.length === 1 && other[0]!.day === sellDay, `${OTHER}: one group with one waiting row`)
}
