/**
 * Plumbing of the demo seed (demo-seed.ts): the checks, the shared context of the stories, a kit for each story (scripts/e2e-ib-kit.ts:
 * its own ticker, its own fake price provider, the script's own clock) and the steps every story is made of.
 * The jobs see only the story's run (the run list of the job's repos is filtered by ticker), so the stories do not disturb one another.
 * Every price of a day is chosen after that morning's orders are known (a rule on the orders sent), so each state is forced.
 */
import { formatUsd } from '../packages/core/src/money'
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { DEFAULT_MR_PARAMS } from '../packages/strategies/src/mean-reversion'
import { etTime } from '../apps/server/src/wire/deps'
import type { getDb } from '../apps/server/src/db/client'
import type { getRepos } from '../apps/server/src/db/repos'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import type { VisionFill } from './e2e-ctx'
import { makeIbKit, type IbKit } from './e2e-ib-kit'

export const POOL_CENTS = 200_000
export const SPLITS = 20

// ---- tiny helpers ---------------------------------------------------------------------------------------------------------------------
const checks: string[] = []
export function check(cond: unknown, label: string): void {
  if (!cond) throw new Error(`DEMO CHECK FAILED: ${label}`)
  checks.push(label)
}
export const checkCount = (): number => checks.length
export type Wire = { side: 'buy' | 'sell'; type: string; kind: string; price: string | null; shares: number; remarks: string[] }
export const TICK = 100n // one cent in myriadths
export const price = (o: Wire): bigint => BigInt(o.price!)
export const usdS = (m: bigint | string): string => formatUsd(BigInt(m))
export const money = (m: bigint | string | null): string => (m === null ? '-' : '$' + usdS(m))
export const centsS = (c: number): string => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toFixed(2)
export const find = (orders: Wire[], kind: string): Wire => {
  const o = orders.find((x) => x.kind === kind)
  if (!o) throw new Error(`no ${kind} order among: ${orders.map((x) => x.kind).join(',')}`)
  return o
}
/** A rule's answer: the day's close and high as dollar text. */
export interface Prices { close: string; high: string }
export const prices = (close: bigint, high: bigint): Prices => ({ close: usdS(close), high: usdS(high) })
/** A close `down` cents under `from` and a high `up` cents over the close. */
export const under = (from: bigint, down: number, up: number): Prices => prices(from - BigInt(down) * TICK, from - BigInt(down) * TICK + BigInt(up) * TICK)

/** New York wall time `hhmm` of `date` as an instant, in either offset (the seed's `--at` may be in winter or summer time). */
export function nyInstant(date: ISODate, hhmm: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const [h, min] = hhmm.split(':').map(Number) as [number, number]
  for (const offset of [4, 5]) {
    const at = new Date(Date.UTC(y, m - 1, d, h + offset, min))
    if (etTime(at) === hhmm) return at
  }
  throw new Error(`no ${hhmm} New York on ${date}`)
}

// ---- the shared context of the stories ------------------------------------------------------------------------------------------------
export interface Shared {
  db: Awaited<ReturnType<typeof getDb>>
  repos: ReturnType<typeof getRepos>
  http: HttpDeps
  c: { ok: (cond: unknown, label: string) => void; req: (m: string, p: string, b?: unknown, tk?: string) => Promise<Response>; token: string }
  sent: { text: string }[]
  /** "Today" and the instant "now" of the seed: the real clock, or the one `--at` gave. */
  today: ISODate
  at: Date
  /** The n-th previous trading day of today: P(1) is the last finished one. */
  P: (n: number) => ISODate
  /** POST /api/captures for the run while the fake vision endpoint reads `fills`; the events of the answer. */
  upload: (runId: number, name: string, fills: VisionFill[]) => Promise<any[]>
}
export interface Story {
  k: IbKit; closes: Record<string, string>; highs: Record<string, string>; pre: Record<string, string>
  id: number; ticker: string; name: string; s: Shared
}
export interface Made { id: number; name: string; ticker: string; label: string; look: string }

/** A kit of one story: its own fake provider, and a job that sees only the story's run. */
export function openStory(s: Shared, ticker: string, name: string): Story {
  const closes: Record<string, string> = {}
  const highs: Record<string, string> = {}
  const pre: Record<string, string> = {}
  const real = s.repos.ibRunRepo
  const repos = { ...s.repos, ibRunRepo: { ...real, list: async () => (await real.list()).filter((r) => r.ticker === ticker) } }
  const dayDeps: DayDeps = {
    today: () => s.today,
    fetchLastClose: async () => { throw new Error('replaced by the kit') },
    crossCheck: async () => ({ agree: true }),
    send: async (_chat, text) => { s.sent.push({ text }) },
    allowedChatIds: [],
    repos: repos as unknown as DayDeps['repos'],
    params: () => DEFAULT_MR_PARAMS,
    digestLang: 'en',
  }
  const k = makeIbKit(s.c as never, dayDeps, s.http, s.sent, { ticker, name, closes, highs, pre })
  k.install()
  return { k, closes, highs, pre, id: 0, ticker, name, s }
}
export const closeStory = (st: Story): void => st.k.restore()

/** Creates the run on its start day (04:00), with the previous close the first morning reads. */
export async function createRun(st: Story, start: ISODate): Promise<void> {
  st.closes[prevTradingDay(start)] = '40.00'
  st.k.clock(start, '04:00')
  const res = await st.k.send('POST', '/ib/runs', { name: st.name, ticker: st.ticker, poolCents: POOL_CENTS, splits: SPLITS, compounding: false })
  check(res.status === 201, `${st.ticker}: POST /api/ib/runs -> 201`)
  st.id = ((await res.json()) as { id: number }).id
  st.k.state.id = st.id
}

export const sentOn = async (st: Story, day: ISODate): Promise<Wire[]> => {
  const row = (await st.k.log()).find((e) => e.tradeDate === day && (e.kind === 'morning' || e.kind === 'resend'))
  if (!row) throw new Error(`${st.ticker}: no orders were sent on ${day}`)
  return row.orders
}

/** The 04:30 job of `day`, with the pre-market price equal to the last close; the orders it sent. */
export async function morningOf(st: Story, day: ISODate): Promise<Wire[]> {
  st.pre[day] = st.closes[prevTradingDay(day)]!
  st.k.clock(day, '04:30')
  const counts: any = await st.k.job(day, false)
  check(counts.sent === 1, `${st.ticker} ${day}: the 04:30 job sent the run's orders (${JSON.stringify(counts)})`)
  return sentOn(st, day)
}

/** Fixes the day's close and high (chosen from the orders just sent) and runs the evening job, which stores both. */
export async function closeOf(st: Story, day: ISODate, p: Prices): Promise<void> {
  st.closes[day] = p.close
  st.highs[day] = p.high
  const res: any = await st.k.evening(day)
  check(res.stored === 1 && res.behind === 0, `${st.ticker} ${day}: the evening job stored the close ${p.close} and the high ${p.high}`)
  st.k.clock(day, '17:10')
}

/** One whole day: the morning job, the rule's prices, the evening job. Returns the orders sent. */
export async function playDay(st: Story, day: ISODate, rule: (orders: Wire[]) => Prices): Promise<Wire[]> {
  const orders = await morningOf(st, day)
  await closeOf(st, day, rule(orders))
  return orders
}

/** The owner types what the day's orders filled, through POST /fills: the fills the app assumed, sells first, at the assumed prices. */
export async function bookAssumed(st: Story, day: ISODate): Promise<void> {
  const d = await st.k.detail()
  const view = d.plan.assumedDays.find((x: any) => x.date === day)
  const rows = (view?.rows ?? []).filter((r: any) => r.outcome === 'filled')
  check(rows.length > 0, `${st.ticker} ${day}: there is something to book`)
  for (const r of [...rows.filter((x: any) => x.side === 'sell'), ...rows.filter((x: any) => x.side === 'buy')]) {
    const res = await st.k.send('POST', `/ib/runs/${st.id}/fills`, { side: r.side, shares: r.shares, price: usdS(r.fillPrice), filledOn: day })
    check(res.status === 201, `${st.ticker} ${day}: typed ${r.side} ${r.shares} sh @ ${usdS(r.fillPrice)} -> 201`)
  }
  const after = await st.k.detail()
  check(!after.plan.assumedDays.some((x: any) => x.date === day && x.open), `${st.ticker} ${day}: the typed fills settled the day`)
}

// ---- the rules that choose a day's prices from the orders sent ------------------------------------------------------------------------
/** First buy: the close (40.00) is under the main row (44.00) and over every ladder row (33.30 and lower): only the main row fills. */
export const firstBuy = (): Prices => ({ close: '40.00', high: '40.40' })
/** The close 1.50 under the main row: the main row fills; the average row (about 40.00, first half) and the ladder rows are under the close. */
export const mainOnly = (o: Wire[]): Prices => under(price(find(o, 'main')), 150, 30)

/** The three days the split and candle stories play: a first buy, then two days of the main row only. */
export async function threeDays(s: Shared, st: Story): Promise<void> {
  await createRun(st, s.P(3))
  await playDay(st, s.P(3), firstBuy)
  await playDay(st, s.P(2), mainOnly)
  await playDay(st, s.P(1), mainOnly)
}
