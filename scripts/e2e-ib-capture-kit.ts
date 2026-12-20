/**
 * Plumbing of the IB screenshot-intake step (e2e-ib-capture*.ts): a run of its own on ticker IBCP, the days it lives on, the fake provider's tables,
 * the run's ledger and the helpers that upload a screenshot and read the run through the product's routes.
 *
 * What each day's close and high do to the orders sent that morning (orders are named by kind; buys are LOC buys at their price, the take-profit
 * is a limit sell). The first buy is 2 sh at 44.00; from day 2 on the plan is first-half with a main row (about 45 or a little less), an average row
 * at the floor of the average price, one ladder row (33.30, the only one inside the 30 % range), from 4 shares a quarter sell (LOC at the star
 * price) and a take-profit (limit at 15 % over the average). Every close below is under the main row and over the ladder row, so the ladder row never
 * fills; the sells fill only where the table says. The average of the run stays between 38.4 and 40.0 all along.
 *   P1  40.00 / 40.60  the first buy fills at the close.
 *   P2  40.00 / 40.40  the main row and the average row (40.00) fill at the close; the take-profit (46.00) is uncertain: the high is under it.
 *   P3  38.00 / 38.40  the main row and the average row (about 38.7 after the ladder fill of day 2) fill at the close; the sells do not.
 *   P4  38.00 / 38.40  the same two rows fill.
 *   P5  38.00 / 38.40  the same two rows fill.
 *   P6  40.50 / 45.00  the close is over the average row (about 38.4) and under the main row (about 41.6): the main row fills. The high reaches the
 *                      take-profit (about 44.1): the limit sell fills at its price. The quarter sell (LOC at the star price, about 41.6) is over the close.
 *   P7  38.00 / 38.40  the main row and the average row fill again.
 *   P8  38.00 / 38.40  the same.
 *   P9  38.00 / 38.40  the same.
 *   P10 38.00 / 38.40  the same.
 *   P11 38.00 / 38.40  the same: both rows are assumed filled, and a screenshot of them is the one the keep step edits, confirms and rejects.
 *   P12 38.00 / 38.40  the same: a screenshot of both rows for the press, and a third fill no order explains.
 *   P13 38.00 / 38.40  the same: a screenshot of both rows whose main row is rejected with `keepImage: true`.
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { feeCents } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { ibBooks, type IbCycleParams, type IbFill } from '../packages/strategies/src/infinite-buying'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { SENT_KINDS } from '../apps/server/src/domain/ib/sent-orders'
import { shownRows } from '../apps/server/test/ib-view-rows'
import { jsonOf, type E2eCtx, type VisionFill } from './e2e-ctx'
import { A, AQ_COST_PPM, AQ_POOL_CENTS, AQ_SPLITS, AQ_VOLATILITY_PPM, px, usd, type OrderWire } from './e2e-ib-assumed-kit'
import { makeIbKit, type IbKit } from './e2e-ib-kit'

export const CP = 'IBCP'
export const CP_NAME = 'E2E IB capture'

const days: ISODate[] = [nextTradingDay(A(14))]
while (days.length < 14) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story, from the one after the last day of the assumed-fills story. */
export const P = (n: number): ISODate => days[n - 1]!

export const CLOSES: Record<string, string> = {
  [prevTradingDay(P(1))]: '40.00', [P(1)]: '40.00', [P(2)]: '40.00', [P(3)]: '38.00', [P(4)]: '38.00', [P(5)]: '38.00', [P(6)]: '40.50', [P(7)]: '38.00', [P(8)]: '38.00', [P(9)]: '38.00', [P(10)]: '38.00', [P(11)]: '38.00', [P(12)]: '38.00', [P(13)]: '38.00',
}
export const HIGHS: Record<string, string> = {
  [P(1)]: '40.60', [P(2)]: '40.40', [P(3)]: '38.40', [P(4)]: '38.40', [P(5)]: '38.40', [P(6)]: '45.00', [P(7)]: '38.40', [P(8)]: '38.40', [P(9)]: '38.40', [P(10)]: '38.40', [P(11)]: '38.40', [P(12)]: '38.40', [P(13)]: '38.40',
}

/** The kit of the story: ticker IBCP and its own fake provider; every morning's pre-market price is the day before's close. */
export function makeCaptureKit(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): IbKit {
  const pre = Object.fromEntries(Object.keys(CLOSES).map((d) => [nextTradingDay(d), CLOSES[d]!]))
  return makeIbKit(c, dayDeps, http, sent, { ticker: CP, name: CP_NAME, closes: CLOSES, highs: HIGHS, pre })
}

// ---- the run's ledger: every fill that counts, booked or assumed, in the order they count --------------------------------------------------
const cycleP: IbCycleParams = { startDate: P(1), poolCents: AQ_POOL_CENTS, surplusCents: 0, splits: AQ_SPLITS, volatilityPpm: AQ_VOLATILITY_PPM, costPpm: AQ_COST_PPM }
let fillSeq = 0
export const feeOf = (price: string, shares: number): number => feeCents(usd(price), shares, AQ_COST_PPM)
export const fill = (side: 'buy' | 'sell', shares: number, price: string, filledOn: ISODate): IbFill =>
  ({ id: ++fillSeq, side, shares, price: usd(price), feeCents: feeOf(price, shares), filledOn })
export type Ledger = IbFill[]

/** The run page's books against the ledger: shares, average price and cash. */
export async function books(k: IbKit, label: string, ledger: Ledger): Promise<any> {
  const d = await k.detail()
  const b = ibBooks(cycleP, ledger, [])
  k.c.ok(d.books.shares === b.shares && d.books.avg === (b.shares > 0 ? b.avg.toString() : null) && d.books.cashCents === b.cashCents,
    `${label}: the run page holds ${b.shares} sh at ${b.shares > 0 ? px(b.avg) : '-'}, cash ${b.cashCents}c`)
  return d
}

// ---- reading and feeding the run ---------------------------------------------------------------------------------------------------------
export const at = (price: string | bigint | null): string => px(BigInt(price!)).slice(1)

/** The newest morning or resend row of `day`, the one the day's labels and assumption are made from; null when no orders were sent that day. */
export const sentRowOf = (k: IbKit, day: ISODate) => k.repos.ibDayLogRepo.latestForDate(k.state.id, day, SENT_KINDS)

/** The orders of that row. */
export async function newestSent(k: IbKit, day: ISODate): Promise<OrderWire[]> {
  const row = await k.repos.ibDayLogRepo.get(k.state.id, (await sentRowOf(k, day))!.id)
  return JSON.parse(row!.ordersJson)
}

/** What the vision model reads for a fill of an order: the order's side and price, and the fill's own shares, price and day. */
export const readFill = (o: OrderWire, date: ISODate, price: string, shares = o.shares): VisionFill =>
  ({ side: o.side, ticker: CP, shares, price, date, orderPrice: at(o.price) })

export const png = (name: string): File => new File([Buffer.from(name)], `${name}.png`, { type: 'image/png' })

/** POST /api/captures for the run (or the strategy `ib`) while the fake vision endpoint reads `fills`; returns the answer's events. */
export async function upload(k: IbKit, fills: VisionFill[], name: string, target: { runId: number } | { strategy: 'ib' } = { runId: k.state.id }): Promise<any[]> {
  const form = new FormData()
  form.append('image', png(name))
  if ('runId' in target) form.append('runId', String(target.runId))
  else form.append('strategy', target.strategy)
  const res = await k.c.upload(fills, form)
  k.c.ok(res.status === 200, `upload ${name} -> 200 (got ${res.status})`)
  return ((await jsonOf(res)) as { events: any[] }).events
}

export const NO_LABELS = { 'as-expected': 0, differs: 0, 'already-booked': 0, 'not-expected': 0, 'no-orders': 0, 'not-checked': 0 }
/** The `ib-outcome` event of a screenshot for this run, as the answer carries it. */
export const outcomeOf = (k: IbKit, outcome: unknown): string => JSON.stringify([{ type: 'ib-outcome', runId: k.state.id, ticker: CP, outcome }])

/** The run's waiting rows as its view shows them, read back by `shownRows`: by stored date, then id. */
export const pendingOf = async (k: IbKit): Promise<any[]> => shownRows((await k.get(`/ib/runs/${k.state.id}/pending/view`)).groups)
export const fillsOf = (k: IbKit): Promise<any[]> => k.get(`/ib/runs/${k.state.id}/fills`)
export const call = (k: IbKit, method: string, path: string, body?: unknown) => k.send(method, `/ib/runs/${k.state.id}${path}`, body)

export type ViewSide = { key: string; handOnly: string | null; disabled: string | null; tags: { t: string; label?: string }[] }
export type ViewLine = { kind: string; left: ViewSide | null; right: ViewSide | null }
export type ViewGroup = { day: ISODate; version: string; key: string; lines: ViewLine[] }
/** The run's Pending view: one group per day with waiting rows or an assumed day. */
export const viewOf = async (k: IbKit): Promise<ViewGroup[]> => ((await k.get(`/ib/runs/${k.state.id}/pending/view`)) as { groups: ViewGroup[] }).groups
const isExpected = (s: ViewSide): boolean => s.tags.some((t) => t.t === 'ib-label' && t.label === 'as-expected')

/**
 * Confirm checked as the owner presses it with the rows labelled as expected ticked (the "New" button ticks every unpaired row the view does not hold back,
 * and the owner leaves the other labels alone): the view first, then the press of the days that have such a row. A row is held back when it is greyed or hand only.
 */
export async function pressExpected(k: IbKit, accept: unknown = null) {
  const groups = (await viewOf(k)).map((g) => ({
    day: g.day, version: g.version, delete: [], keep: [],
    take: g.lines.flatMap((l) => (l.kind === 'new' && l.left !== null && l.left.key.startsWith('L') && l.left.handOnly === null && l.left.disabled === null && isExpected(l.left) ? [{ key: l.left.key }] : [])),
  }))
  return call(k, 'POST', '/pending/confirm-checked', { groups: groups.filter((g) => g.take.length > 0), accept })
}

/** Confirm checked for one waiting row alone, as the view shows it now: its day's group with the row ticked (and kept with `keep`), and the day's `accept` when one is given. */
export async function pressRow(k: IbKit, rowId: number, o: { keep?: boolean; accept?: Record<string, unknown> } = {}): Promise<Response> {
  const key = `L${rowId}`
  const g = (await viewOf(k)).find((x) => x.lines.some((l) => l.left !== null && l.left.key === key))
  if (g === undefined) throw new Error(`no view group holds ${key}`)
  return call(k, 'POST', '/pending/confirm-checked', {
    groups: [{ day: g.day, version: g.version, take: [{ key }], delete: [], keep: o.keep ? [key] : [] }],
    accept: o.accept === undefined ? null : { day: g.day, ...o.accept },
  })
}
export const marksOf = async (k: IbKit): Promise<string[]> => (await k.repos.ibSettledDayRepo.listForRun(k.state.id)).map((m) => `${m.tradeDate} ${m.how}`)

/** The status of GET /api/captures/:id/image: 200 while a row of the screenshot waits, 404 once the last one was decided. */
export const imageStatus = async (k: IbKit, captureId: number): Promise<number> => (await k.c.req('GET', `/captures/${captureId}/image`, undefined, k.c.token)).status

/** The run page, the runs list, the dashboard and /status follow the screenshot rows that wait. */
export async function followsRows(k: IbKit, label: string, waiting: number): Promise<void> {
  const d = await k.detail()
  const listed = ((await k.get('/ib/runs')) as any[]).find((r) => r.id === k.state.id)
  const onDashboard = (await k.get('/dashboard')).groups[2].runs.find((r: any) => r.id === k.state.id)
  const before = k.c.bot.msgs.length
  await k.c.bot.onStatus('chat-1')
  const status = k.c.bot.msgs.slice(before).map((m) => m.text).find((text) => text.includes(CP))
  const line = waiting === 1 ? t('ib-status-waiting-one', 'en') : t('ib-status-waiting', 'en', { n: waiting })
  k.c.ok(d.waitingCount === waiting && listed?.waitingCount === waiting, `${label}: the run page and the runs list count ${waiting} waiting`)
  k.c.ok(onDashboard?.waiting === d.pendingCount + waiting, `${label}: the dashboard's waiting figure is the ${d.pendingCount} open days plus the ${waiting} rows: ${onDashboard?.waiting}`)
  k.c.ok(status !== undefined && (waiting === 0 ? !status.includes('screenshot fill') : status.includes(line)), `${label}: /status ${waiting === 0 ? 'has no screenshot line' : `says "${line}"`}`)
}
