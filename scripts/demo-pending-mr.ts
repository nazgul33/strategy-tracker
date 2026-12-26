/**
 * The mean-reversion stories of the pending demo, made through the real routes and the capture pipeline:
 *   DEMOM  a buy day `P(2)` of seven lines from two screenshots and a sell day `P(1)` (buckets are 1-based on the page):
 *            46.00  a screenshot-booked fill of 3 of 5 shares, read again with 5: an open correction (`update`)
 *            45.10  a second correction (a price read again) on a fill that is not the newest of its bucket (`update`, its fill `notAlone`)
 *            44.50  a row equal to a typed fill (`same`)
 *            43.00  a row no fill is left for: booked as a new fill, with the bucket picker (`new`)
 *            42.03  a row 0.03 from a typed fill, replaced in place (`differs`)
 *            0.00   a row whose price was not read (`new`, greyed `missing` until the owner edits it; written by SQL, no route makes one)
 *            47.00  the older fill of a two-fill bucket that no row shows (`booked-only`, greyed `not-last`)
 *          and a sell of 1 share that three held buckets could take (`needs-bucket`)
 *   DEMON  a typed bucket of 3 shares, a buy of 5 on `P(2)` into an empty bucket and a sell of 3 on `P(1)`: the page offers the sell the typed bucket only; once the
 *          buy is booked two buckets fit, so the first press books the buy and refuses the sell `choose-bucket`, and a second press with a picked bucket books it
 * The checks read the pending view (`GET /api/mr/pending/view`).
 */
import { check, describeGroup, kindsText, storyImage, upload, type Demo, type Made, type WireGroup, type WireLine } from './demo-pending-kit'
import type { VisionFill } from './e2e-ctx'

const TICKER = 'DEMOM'
const OTHER = 'DEMON'
const BUY_TYPE = '매수/보통(지정가)'

const usd = (cents: number): string => (cents / 100).toFixed(2)
const myriad = (cents: number): string => String(cents * 100)

interface BuyOpts { ticker?: string; shares: number; cents: number; read?: number; orderedShares?: number; time: string; day: string }
/** A buy as the screenshot reads it: the order is read whole (price, ordered shares and time), `read` is the fill price when it is not the order's. */
const buy = (o: BuyOpts): VisionFill => ({
  side: 'buy', ticker: o.ticker ?? TICKER, shares: o.shares, price: usd(o.read ?? o.cents), date: o.day, orderType: BUY_TYPE,
  orderPrice: usd(o.cents), orderedShares: o.orderedShares ?? o.shares, orderTime: o.time,
})
/** A sell the screenshot reads with no order type: nothing says which bucket it belongs to. */
const sell = (ticker: string, shares: number, cents: number, day: string): VisionFill => ({ side: 'sell', ticker, shares, price: usd(cents), date: day })

type Wire = { runId: number; name: string; ticker: string; status: string; groups: WireGroup[] }
async function pendingView(d: Demo): Promise<Wire[]> {
  const res = await d.req('GET', '/mr/pending/view')
  if (res.status !== 200) throw new Error(`GET /api/mr/pending/view -> ${res.status}`)
  return ((await res.json()) as { runs: Wire[] }).runs
}

export async function storyMr(d: Demo): Promise<Made[]> {
  const buyDay = d.P(2)
  const sellDay = d.P(1)

  const post = async (path: string, body: unknown, status: number, label: string): Promise<any> => {
    const res = await d.req('POST', path, body)
    check(res.status === status, `${label} -> ${status} (got ${res.status})`)
    return res.json()
  }
  const createRun = async (name: string, ticker: string): Promise<number> => {
    const body = await post('/mr/runs', { name, ticker, poolCents: 5_000_000, costPpm: 1_000 }, 201, `POST /api/mr/runs ${ticker}`)
    return body.id
  }
  const typed = async (id: number, shares: number, cents: number, day: string, bucketIdx: number): Promise<void> => {
    await post(`/mr/runs/${id}/fills`, { side: 'buy', shares, price: usd(cents), filledOn: day, bucketIdx }, 200, `typed buy ${shares} sh @ ${usd(cents)} on ${day} into bucket ${bucketIdx + 1}`)
  }
  const rowOf = async (id: number, side: string, day: string, cents: number): Promise<any> => {
    const rows = (await (await d.req('GET', '/mr/pending')).json()) as any[]
    const row = rows.find((r) => r.runId === id && r.side === side && r.filledOn === day && r.price === myriad(cents))
    if (!row) throw new Error(`no waiting ${side} row of ${day} at ${usd(cents)}`)
    return row
  }
  // a first screenshot's row booked through the single confirm route into the bucket it starts, as before Confirm checked
  const book = async (id: number, row: any, bucketIdx: number, label: string): Promise<void> => {
    await post(`/mr/pending/${row.id}/confirm`, { overrides: { bucketIdx, bucketIntent: 'start' }, keepImage: false }, 200, `confirm ${label} into bucket ${bucketIdx + 1}`)
  }
  const outcome = (events: any[]): { pending: number; conflicts: number } => ({ pending: events[0]?.outcome?.pending?.length ?? 0, conflicts: events[0]?.outcome?.conflicts?.length ?? 0 })

  // ---- DEMOM --------------------------------------------------------------------------------------------------------------------------
  const m = await createRun('DEMOM: seven lines and a sell', TICKER)
  const at = (cents: number, shares: number, time: string, over: Partial<BuyOpts> = {}): VisionFill => buy({ shares, cents, time, day: buyDay, ...over })

  // shot 0: two fills booked first from a screenshot, one each into buckets 1 and 2 (3 of an order of 5 shares; 2 of 2)
  const grown = (shares: number): VisionFill => at(4600, shares, '10:01:00', { orderedShares: 5 })
  const reread: VisionFill = at(4500, 2, '10:02:00', { read: 4510 })
  const shot0 = await upload(d, m, await storyImage('Shot 0: two fills booked first', [grown(3), at(4500, 2, '10:02:00')]))
  check(outcome(shot0).pending === 2, `${TICKER}: shot 0 leaves two rows waiting: ${JSON.stringify(shot0[0]?.outcome)}`)
  await book(m, await rowOf(m, 'buy', buyDay, 4600), 0, 'the 3 of 5 shares at 46.00')
  await book(m, await rowOf(m, 'buy', buyDay, 4500), 1, 'the 2 shares at 45.00')

  // shot 1: both orders read again (5 shares now; 45.10 for the price) and two rows; shot 2: a row to be booked new and a row with no price read
  const shot1 = await upload(d, m, await storyImage('Shot 1: two orders read again, two rows', [grown(5), reread, at(4450, 3, '10:03:00'), at(4203, 4, '10:04:00')]))
  check(outcome(shot1).pending === 2 && outcome(shot1).conflicts === 2, `${TICKER}: shot 1 opens two corrections and leaves the two rows waiting: ${JSON.stringify(shot1[0]?.outcome)}`)
  const shot2 = await upload(d, m, await storyImage('Shot 2: a new row and a price not read', [at(4300, 2, '10:05:00'), at(4100, 2, '10:06:00')]))
  check(outcome(shot2).pending === 2, `${TICKER}: shot 2 leaves two rows waiting: ${JSON.stringify(shot2[0]?.outcome)}`)
  // The intake refuses a fill with no price (`validateFill`) and an edit refuses a price of 0, so no route can make a row whose price was not read:
  // the seed writes one as the owner's older rows hold it, with the row and its read at 0.
  const unread = await rowOf(m, 'buy', buyDay, 4100)
  await d.db.$client.query('UPDATE mr_pending_fills SET price = 0 WHERE id = ?', [unread.id])
  await d.db.$client.query("UPDATE capture_reads SET price = 0 WHERE pending_strategy = 'mr' AND pending_id = ?", [unread.id])

  // the owner's typed fills, after the screenshots: one added to bucket 2 (so its first fill is no longer its newest), the pair of the 44.50 row, the
  // older fill of bucket 3 that no row shows and the fill 0.03 under the 42.03 row, added to the same bucket
  await typed(m, 3, 4450, buyDay, 1)
  await typed(m, 2, 4700, buyDay, 2)
  await typed(m, 4, 4200, buyDay, 2)

  // the sell day: one screenshot of one sell that three held buckets could take
  const shot3 = await upload(d, m, await storyImage('Shot 3: a sell', [sell(TICKER, 1, 4800, sellDay)]))
  check(outcome(shot3).pending === 1, `${TICKER}: the sell row waits: ${JSON.stringify(shot3[0]?.outcome)}`)

  // ---- DEMON --------------------------------------------------------------------------------------------------------------------------
  const n = await createRun('DEMON: a sell two buckets fit after the buy', OTHER)
  await typed(n, 3, 1900, d.P(3), 0)
  const shotN = await upload(d, n, await storyImage('DEMON: a buy and a sell', [buy({ ticker: OTHER, shares: 5, cents: 2000, time: '10:20:00', day: buyDay }), sell(OTHER, 3, 2100, sellDay)]))
  check(outcome(shotN).pending === 2, `${OTHER}: the buy and the sell wait: ${JSON.stringify(shotN[0]?.outcome)}`)

  return [
    { id: m, name: 'DEMOM: seven lines and a sell', ticker: TICKER, label: 'MR M', look: `Pending page: ${buyDay} buys (update 2, same 1, differs 1, booked only 1, new 2; 2 screenshots; one row greyed missing, one fill greyed not-last, one fill ticking only with its row) and ${sellDay} sells (needs a bucket)` },
    { id: n, name: 'DEMON: a sell two buckets fit after the buy', ticker: OTHER, label: 'MR N', look: `Pending page: a ${buyDay} buy into an empty bucket and a ${sellDay} sell of 3 shares that the typed bucket fits now and the new bucket will fit too: the first press books the buy and refuses the sell choose-bucket, then pick a bucket and press again` },
  ]
}

const groupOf = (groups: WireGroup[], day: string, side: string): WireGroup => {
  const g = groups.find((x) => x.day === day && x.side === side)
  if (!g) throw new Error(`no ${side} group of ${day} among: ${groups.map((x) => x.key).join(', ')}`)
  return g
}
const lineOf = (g: WireGroup, pick: (l: WireLine) => boolean, what: string): WireLine => {
  const l = g.lines.find(pick)
  if (!l) throw new Error(`no line for ${what} in ${g.key}`)
  return l
}

/** The pending view of the two runs: the kinds each group shows, and the greyed and picked boxes the stories are built for. */
export async function verifyMr(d: Demo, made: Made[]): Promise<void> {
  const [m, n] = [made.find((x) => x.ticker === TICKER)!, made.find((x) => x.ticker === OTHER)!]
  const buyDay = d.P(2), sellDay = d.P(1)
  const runs = (await pendingView(d)).filter((r) => r.ticker === TICKER || r.ticker === OTHER)
  check(runs.length === 2 && runs.map((r) => r.runId).join() === [m.id, n.id].sort((a, b) => a - b).join(), `the MR view has two run heads: ${runs.map((r) => r.ticker).join(', ')}`)

  const groups = runs.find((r) => r.runId === m.id)!.groups
  for (const g of groups) for (const line of describeGroup(g)) console.log(line)
  check(groups.map((g) => g.key).join() === `${buyDay}:buy,${sellDay}:sell`, `${TICKER}: the view holds the buy day ${buyDay}, then the sell day ${sellDay}: ${groups.map((g) => g.key).join()}`)
  const buys = groupOf(groups, buyDay, 'buy')
  check(kindsText(buys) === 'same 1, update 2, differs 1, booked-only 1, new 2', `${TICKER}: the buy day shows ${kindsText(buys)}`)
  check(buys.shots.length === 2, `${TICKER}: the buy day has 2 screenshots (${buys.shots.map((s) => s.rows).join(', ')} rows each)`)

  const updates = buys.lines.filter((l) => l.kind === 'update')
  check(updates.every((l) => l.left!.key.startsWith('C') && l.right!.key.startsWith('R')), `${TICKER}: both update lines are corrections (C) of a booked fill (R)`)
  const grown = lineOf(buys, (l) => l.kind === 'update' && l.left!.shares === 5, 'the grown order')
  check(grown.right!.shares === 3 && grown.left!.price === grown.right!.price && grown.right!.notAlone === null && grown.right!.bucket === 0,
    `${TICKER}: the grown order reads 5 shares against the 3 booked in bucket 1; its fill is the newest of its bucket, so R alone may be ticked`)
  const priced = lineOf(buys, (l) => l.kind === 'update' && l.left!.shares === 2, 'the price read again')
  check(priced.left!.price === myriad(4510) && priced.right!.price === myriad(4500) && priced.right!.bucket === 1, `${TICKER}: the second correction reads 45.10 against the booked 45.00 in bucket 2`)
  const notAlone = buys.lines.filter((l) => l.right?.notAlone === 'not-last')
  check(notAlone.length === 1 && notAlone[0] === priced && priced.right!.disabled === null, `${TICKER}: its fill is not the newest of bucket 2, so it ticks only together with its correction (notAlone, not greyed)`)

  const same = lineOf(buys, (l) => l.kind === 'same', 'the same fill')
  check(same.left!.price === myriad(4450) && same.right!.source === 'typed' && same.left!.disabled === 'same' && same.right!.disabled === 'same', `${TICKER}: the 44.50 row equals the typed fill, both greyed (Confirm clears the row)`)
  const differs = lineOf(buys, (l) => l.kind === 'differs', 'the differing fill')
  check(differs.left!.price === myriad(4203) && differs.right!.price === myriad(4200) && differs.right!.source === 'typed' && differs.right!.notAlone === null && differs.left!.disabled === null,
    `${TICKER}: the 42.03 row differs from the typed 42.00 by 0.03; both may be ticked to replace the fill in place`)
  const only = lineOf(buys, (l) => l.kind === 'booked-only', 'the booked-only fill')
  check(only.right!.price === myriad(4700) && only.right!.disabled === 'not-last' && only.right!.bucket === 2, `${TICKER}: the typed 47.00 fill is booked only, greyed not-last: the newer 42.00 fill is on top of it in bucket 3`)

  const fresh = lineOf(buys, (l) => l.kind === 'new' && l.left!.price === myriad(4300), 'the new row')
  check(fresh.left!.disabled === null && fresh.left!.handOnly === null && fresh.left!.pick!.mergeable.length === 3 && fresh.left!.pick!.empty.length === 7,
    `${TICKER}: the 43.00 row can be ticked and booked as a new fill: the picker offers 3 held buckets to add to and 7 empty ones to start`)
  const missing = lineOf(buys, (l) => l.kind === 'new' && l.left!.price === '0', 'the row with no price')
  check(missing.left!.disabled === 'missing', `${TICKER}: the row whose price was not read is greyed missing until it is edited`)

  const sells = groupOf(groups, sellDay, 'sell')
  check(kindsText(sells) === 'same 0, update 0, differs 0, booked-only 0, new 1' && sells.shots.length === 1, `${TICKER}: the sell day shows ${kindsText(sells)}`)
  const needs = sells.lines[0]!.left!
  check(needs.tags.some((t) => t.t === 'needs-bucket') && needs.pick!.needsBucket && needs.pick!.held.length === 3, `${TICKER}: the sell needs a bucket (3 held buckets could take it)`)

  const other = runs.find((r) => r.runId === n.id)!.groups
  for (const g of other) for (const line of describeGroup(g)) console.log(line)
  check(other.map((g) => g.key).join() === `${buyDay}:buy,${sellDay}:sell`, `${OTHER}: the view holds a buy day ${buyDay} and a sell day ${sellDay}`)
  const nBuy = groupOf(other, buyDay, 'buy').lines[0]!.left!
  check(nBuy.pick!.empty.length === 9 && nBuy.disabled === null, `${OTHER}: the buy starts an empty bucket (9 of 10 are empty)`)
  const nSell = groupOf(other, sellDay, 'sell').lines[0]!.left!
  check(!nSell.tags.some((t) => t.t === 'needs-bucket') && !nSell.pick!.needsBucket && nSell.pick!.held.length === 1 && nSell.pick!.held[0]!.shares === 3 && nSell.disabled === null,
    `${OTHER}: the 3-share sell shows no needs-bucket and is offered one bucket, the typed one of 3 shares; the buy's bucket of 5 will fit it too once ${buyDay} is booked, so the first press refuses it choose-bucket`)
}
