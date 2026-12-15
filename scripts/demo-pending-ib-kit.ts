/**
 * The plumbing of the IB stories of the pending demo (scripts/demo-pending-ib.ts, scripts/demo-pending-ib-asks.ts): the demo's context seen as the
 * demo seed's `Shared` (so its kit and steps run here), a run on a fake ticker started on a chosen day, the day's prices that say a day is quiet,
 * a story's upload with a view of what it left waiting, and the press body the web would send for a group.
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { etTime } from '../apps/server/src/domain/ny-time'
import { check, upload, storyImage, type Demo, type WireGroup } from './demo-pending-kit'
import { find, openStory, price, prices, TICK, usdS, type Prices, type Shared, type Story, type Wire } from './demo-seed-kit'
import type { VisionFill } from './e2e-ctx'

/** The demo's context as the demo seed's shared context: the same app, the same clock, a list the IB jobs' messages go to. */
export function sharedOf(d: Demo): Shared {
  return {
    db: d.db, repos: d.repos, http: d.http, sent: [], today: d.today, at: d.at, P: d.P,
    c: { ok: check, req: async (m, p, b) => d.req(m, p, b), token: 'demo' },
    upload: async () => { throw new Error('the IB stories upload through the pending demo kit') },
  }
}

export { openStory }

/** Starts the story's run on `start` (04:00): no ladder rows, so that a day's orders are the main row, the average row, the sells and nothing else. */
export async function startRun(st: Story, start: ISODate, poolCents: number): Promise<void> {
  st.closes[prevTradingDay(start)] = '40.00'
  st.k.clock(start, '04:00')
  const res = await st.k.send('POST', '/ib/runs', { name: st.name, ticker: st.ticker, poolCents, splits: 20, compounding: false, ladderMaxRows: 0 })
  check(res.status === 201, `${st.ticker}: POST /api/ib/runs -> 201 (got ${res.status})`)
  st.id = ((await res.json()) as { id: number }).id
  st.k.state.id = st.id
}

/** A day nothing fills on: the close is half a cent over the main row (over the buy rows, under the star price of the quarter sell), the high far under the take-profit. */
export const quiet = (o: Wire[]): Prices => {
  const close = price(find(o, 'main')) + TICK / 2n
  return prices(close, close + 10n * TICK)
}

/** Epoch seconds of `hhmm` New York time on `day`, whichever of the two offsets reads that time there. */
export function nyEpoch(day: ISODate, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  for (const offset of [5, 4]) {
    const at = Date.parse(`${day}T00:00:00Z`) + (h + offset) * 3_600_000 + m * 60_000
    if (etTime(new Date(at)) === hhmm) return at / 1000
  }
  throw new Error(`no ${hhmm} New York on ${day}`)
}

/** A fill as the vision model reads it for an order: the order's side and price, the fill's own shares, price and day. */
export const readOf = (ticker: string, o: Wire, day: ISODate, fillPrice: string, shares = o.shares): VisionFill => ({
  side: o.side, ticker, shares, price: fillPrice, date: day, orderPrice: usdS(o.price!),
})

/** A rendered screenshot of `fills` through the real intake of the run; the waiting rows it left. */
export async function shot(d: Demo, runId: number, name: string, fills: VisionFill[]): Promise<any> {
  const events = await upload(d, runId, await storyImage(name, fills))
  const outcome = events[0]?.outcome
  check(events.length === 1 && events[0].type === 'ib-outcome' && outcome.waiting === fills.length && outcome.dropped === 0,
    `${name}: ${fills.length} row(s) wait (${JSON.stringify(outcome?.labels)}), none dropped: ${JSON.stringify(events[0])}`)
  return outcome
}

/** What the page sends to confirm a row one by one: the label, the kind it books as, and whether it is marked. */
export const seenOf = (r: any) => ({ label: r.label, kind: r.bookKind, marked: r.dupPrice !== null })

/** The waiting rows of a run (`GET /api/ib/runs/:id/pending`). */
export async function waitingRows(d: Demo, runId: number): Promise<any[]> {
  return (await d.req('GET', `/ib/runs/${runId}/pending`)).json() as Promise<any[]>
}

export interface Ticks { take?: string[]; delete?: string[]; settle?: number[] | null }

/** The group of a press body as the web sends it: the day, the version it saw and the ticked keys. */
export const pressGroup = (g: WireGroup, t: Ticks) => ({
  day: g.day, version: g.version, take: (t.take ?? []).map((key) => ({ key })), delete: t.delete ?? [], keep: [] as string[], settle: t.settle === undefined ? null : t.settle === null ? null : { filled: t.settle },
})

/** POST /api/ib/runs/:id/pending/confirm-checked with the groups and the answers given; the parsed answer. */
export async function press(d: Demo, runId: number, groups: ReturnType<typeof pressGroup>[], accept: Record<string, unknown> | null = null): Promise<any> {
  const res = await d.req('POST', `/ib/runs/${runId}/pending/confirm-checked`, { groups, accept })
  check(res.status === 200, `POST /api/ib/runs/${runId}/pending/confirm-checked -> 200 (got ${res.status})`)
  return res.json()
}

/** What a press must leave alone: the run's fills, its waiting rows' statuses and the settle marks, as text. */
export async function stateOf(d: Demo, runId: number): Promise<string> {
  const [fills, rows] = await Promise.all([d.req('GET', `/ib/runs/${runId}/fills`).then((r) => r.json()), waitingRows(d, runId)])
  const [marks] = (await d.db.$client.query('SELECT trade_date, how FROM ib_settled_days WHERE run_id = ? ORDER BY trade_date', [runId])) as unknown as [unknown[]]
  return JSON.stringify({ fills, rows: rows.map((r) => [r.id, r.status, r.shares, r.price]), marks })
}
