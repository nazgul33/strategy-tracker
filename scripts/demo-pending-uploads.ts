/**
 * The upload pictures of the pending demo (scripts/demo-pending-serve.ts): two per strategy, each a screenshot the owner uploads in the browser
 * on top of the stories, so that the view pairs new rows with what the days already hold. Every answer is built for the days the stories' groups
 * are on now (`readUploadDays` reads them from the demo database), so the pictures stay right whatever the hour the seed ran.
 *
 * They add to the days of DEMOV, DEMOK and DEMOM on purpose: the sample screenshots, which would spoil a story, are put on other days
 * (`storyDays`, scripts/demo-pending-kit.ts). The rows are chosen against the stories' marks and pairings (see docs/agentic_dev/testing/demo-pending.md).
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import type { getDb } from '../apps/server/src/db/client'
import { check, fail, storyImage, type Demo, type Made } from './demo-pending-kit'
import { imageHash, STORY_TICKER, type Story, type StoryImage } from './demo-pending-vision'
import type { VisionFill } from './e2e-ctx'

export interface UploadDays { vrBuyDay: string; vrSellDay: string; ibRowsDay: string; mrDay: string; tickers: { vr: string; ib: string; mr: string } }

/** What each upload file is for: the story it adds to and what its rows are in the view. */
export interface UploadNote { story: Story; adds: string; last?: true }

export const UPLOAD_NOTES: Record<string, UploadNote> = {
  'vr-next-shot.png': { story: 'vr', adds: 'rungs 3 to 5 again (dropped: already waiting or booked) and rung 31 of the buy day (one new row, 3 shares, tickable)' },
  'vr-late-sell.png': { story: 'vr', adds: 'a sixth row of the sell day, a sell of 2 shares at 22.50 (new)' },
  'ib-take-profit-rest.png': { story: 'ib', adds: 'the take-profit read for 3 shares on the screenshot day: it pairs with the 2 booked as an update, and the 5-share row the day waited with before becomes a new row (marked: hand only)', last: true },
  'ib-average-row.png': { story: 'ib', adds: 'a buy of the average row on the screenshot day (new; marked as a possible duplicate by the typed fill of the day, so hand only)' },
  'mr-new-row.png': { story: 'mr', adds: 'a buy of 6 shares at 44.00 on the buy day (new: the picker offers the held buckets and the empty ones)' },
  'mr-grown-order.png': { story: 'mr', adds: 'the 46.00 order read again at 4 shares: a correction that pairs with the fill booked with 3 (update), the older correction of 5 shares turns greyed unpaired (dismiss it)', last: true },
}

/** The orders of DEMOK's screenshot day the IB uploads read (the seed's engine makes them; the seed checks them against the day's stored orders). */
export const IB_UPLOAD_ORDERS = { average: { shares: 2, price: '40.00' }, takeProfit: { shares: 5, price: '46.00', rest: 3 } } as const

const VR_BUY_TYPE = '매수/보통(지정가)'
const VR_SELL_TYPE = '매도/보통(지정가)'
const MR_BUY_TYPE = '매수/보통(지정가)'

const usd = (cents: number): string => (cents / 100).toFixed(2)
/** Rung `i` of DEMOV's buy day as scripts/demo-pending-vr.ts reads it: the price 20.00 less 0.10 per rung before it, its own order time. */
const vrRung = (ticker: string, day: string, i: number, shares: number): VisionFill => ({
  side: 'buy', ticker, shares, price: usd(2000 - 10 * (i - 1)), date: day, orderType: VR_BUY_TYPE,
  orderPrice: usd(2000 - 10 * (i - 1)), orderedShares: shares, orderTime: `10:00:${String(i).padStart(2, '0')}`,
})

const picture = async (file: string, title: string, fills: VisionFill[]): Promise<StoryImage> => ({ ...(await storyImage(title, fills)), name: file })

/** The six upload images, in the order of `UPLOAD_NOTES`. */
export async function demoUploads(read: UploadDays): Promise<StoryImage[]> {
  const { vr, ib, mr } = read.tickers
  const ibFill = (side: 'buy' | 'sell', shares: number, price: string): VisionFill => ({ side, ticker: ib, shares, price, date: read.ibRowsDay, orderPrice: price })
  const mrBuy = (shares: number, cents: number, orderedShares: number, time: string): VisionFill => ({
    side: 'buy', ticker: mr, shares, price: usd(cents), date: read.mrDay, orderType: MR_BUY_TYPE, orderPrice: usd(cents), orderedShares, orderTime: time,
  })
  return [
    // rungs 3 to 5 have 2 shares as in the story; rung 31 has 3 so that no typed fill of the day marks it (the mark of a typed fill with no order price is by shares)
    await picture('vr-next-shot.png', 'Upload: the next shot (rungs 3 to 5 again, rung 31)', [
      vrRung(vr, read.vrBuyDay, 3, 2), vrRung(vr, read.vrBuyDay, 4, 2), vrRung(vr, read.vrBuyDay, 5, 2), vrRung(vr, read.vrBuyDay, 31, 3),
    ]),
    await picture('vr-late-sell.png', 'Upload: a late sell row', [
      { side: 'sell', ticker: vr, shares: 2, price: '22.50', date: read.vrSellDay, orderType: VR_SELL_TYPE, orderPrice: '22.50', orderedShares: 2, orderTime: '10:10:06' },
    ]),
    await picture('ib-take-profit-rest.png', 'Upload: the rest of the take-profit', [ibFill('sell', IB_UPLOAD_ORDERS.takeProfit.rest, IB_UPLOAD_ORDERS.takeProfit.price)]),
    await picture('ib-average-row.png', 'Upload: the average row', [ibFill('buy', IB_UPLOAD_ORDERS.average.shares, IB_UPLOAD_ORDERS.average.price)]),
    await picture('mr-new-row.png', 'Upload: a new buy', [mrBuy(6, 4400, 6, '10:07:00')]),
    await picture('mr-grown-order.png', 'Upload: the 46.00 order grown', [mrBuy(4, 4600, 5, '10:01:00')]),
  ]
}

// ---- the days of the stories now ---------------------------------------------------------------------------------------------------------
/** The day most of the rows are on (the latest on a tie). */
export function commonDay(days: readonly string[]): string | null {
  const count = new Map<string, number>()
  for (const d of days) count.set(d, (count.get(d) ?? 0) + 1)
  let best: string | null = null
  for (const [d, n] of [...count].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (best === null || n >= count.get(best)!) best = d
  return best
}

type Db = Awaited<ReturnType<typeof getDb>>

/** The days of the three stories' groups as they are in the database: where the rows of each run's screenshots stand (a row with no date read is left out). */
export async function readUploadDays(db: Db, tickers: UploadDays['tickers']): Promise<UploadDays> {
  const days = async (sql: string, ticker: string): Promise<string[]> => {
    const [rows] = (await db.$client.query(sql, [ticker])) as unknown as [{ day: string }[]]
    return rows.map((r) => r.day)
  }
  const dayOf = async (what: string, sql: string, ticker: string): Promise<string> =>
    commonDay(await days(sql, ticker)) ?? fail(`the database has no ${what} of ${ticker}: build it with scripts/demo-pending.ts first`)
  const vrRows = (side: string): string => `SELECT DATE_FORMAT(p.filled_on, '%Y-%m-%d') AS day FROM vr_pending_fills p JOIN strategy_runs r ON r.id = p.run_id WHERE r.ticker = ? AND p.date_read = 1 AND p.side = '${side}'`
  return {
    vrBuyDay: await dayOf('screenshot buy row', vrRows('buy'), tickers.vr),
    vrSellDay: await dayOf('screenshot sell row', vrRows('sell'), tickers.vr),
    ibRowsDay: await dayOf('screenshot row', "SELECT DATE_FORMAT(p.filled_on, '%Y-%m-%d') AS day FROM ib_pending_fills p JOIN strategy_runs r ON r.id = p.run_id WHERE r.ticker = ? AND p.date_read = 1", tickers.ib),
    mrDay: await dayOf('screenshot buy row', "SELECT DATE_FORMAT(filled_on, '%Y-%m-%d') AS day FROM mr_pending_fills WHERE ticker = ? AND side = 'buy'", tickers.mr),
    tickers,
  }
}

/**
 * `P(n)` of the build that made the database, from the day its stories' screenshot rows are on (the buy day of DEMOV is that build's `P(2)`), so the
 * days of the samples keep clear of the stories' days even when the server runs on another day than the seed did. Only n of 2 and more is known.
 */
export function seedDays(read: UploadDays): (n: number) => ISODate {
  return (n) => {
    if (n < 2) throw new Error(`P(${n}) of the seed is not known: only P(2) and the days before it`)
    let day = read.vrBuyDay as ISODate
    for (let i = 2; i < n; i++) day = prevTradingDay(day)
    return day
  }
}

/**
 * What the upload pictures lean on, checked against the seeded database: the days they are built for are the stories' days, no picture is one of the
 * story images the seed sent (a story image's answer would otherwise be overwritten, and an upload of it dropped as a duplicate), and the orders the
 * IB pictures read are the orders DEMOK's screenshot day was sent with.
 */
export async function verifyUploads(d: Demo, made: Made[]): Promise<void> {
  const read = await readUploadDays(d.db, STORY_TICKER)
  check(read.vrBuyDay === d.P(2) && read.vrSellDay === d.P(1) && read.ibRowsDay === d.P(2) && read.mrDay === d.P(2),
    `the upload pictures are built for the days the groups are on: ${JSON.stringify([read.vrBuyDay, read.vrSellDay, read.ibRowsDay, read.mrDay])}`)
  const pictures = await demoUploads(read)
  check(pictures.map((p) => p.name).join() === Object.keys(UPLOAD_NOTES).join(), `the six upload pictures are the ones noted: ${pictures.map((p) => p.name).join(', ')}`)
  const sent = new Set(d.answers.keys())
  const same = (await Promise.all(pictures.map(async (p) => (sent.has(await imageHash(p.bytes)) ? p.name : null)))).filter((n) => n !== null)
  check(same.length === 0, `no upload picture is a story image the seed sent (${sent.size} story images)`)

  const k = made.find((m) => m.ticker === STORY_TICKER.ib)!
  const [rows] = (await d.db.$client.query(
    "SELECT orders_json FROM ib_day_logs WHERE run_id = ? AND trade_date = ? AND kind IN ('morning', 'resend') ORDER BY id DESC LIMIT 1", [k.id, read.ibRowsDay])) as unknown as [{ orders_json: string }[]]
  const orders = JSON.parse(rows[0]?.orders_json ?? '[]') as { kind: string; shares: number; price: string }[]
  const order = (kind: string): { shares: number; price: string } | null => { const o = orders.find((x) => x.kind === kind); return o ? { shares: o.shares, price: (Number(o.price) / 10_000).toFixed(2) } : null }
  const { average, takeProfit } = IB_UPLOAD_ORDERS
  check(JSON.stringify(order('average')) === JSON.stringify({ shares: average.shares, price: average.price }) && order('take-profit')?.shares === takeProfit.shares && order('take-profit')?.price === takeProfit.price,
    `${STORY_TICKER.ib}: the orders of ${read.ibRowsDay} are ${average.shares} sh average at ${average.price} and ${takeProfit.shares} sh take-profit at ${takeProfit.price}, which the IB pictures read: ${JSON.stringify(orders.map((o) => [o.kind, o.shares, o.price]))}`)
}
