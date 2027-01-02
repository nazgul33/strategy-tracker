import type { ISODate } from '@st/core'
import { IB_ENGINE_VERSION, type IbOrder } from '@st/strategies/infinite-buying'
import { logRow, wire } from '../src/domain/ib/day-log'
import { fixDay, type IbLoggedDay } from '../src/domain/ib/fix-day'
import { loggedSeq } from '../src/domain/ib/log-light'
import { splitOrders, storedDaysOf } from '../src/domain/ib/day-plan'
import { cycleDays } from '../src/domain/ib/cycle-days'
import type { IbParts } from '../src/domain/ib/load'
import { partsOfLogRow } from '../src/domain/ib/plan-backfill'
import { nyNowOf } from '../src/domain/ib/order-day'
import { orderDto } from '../src/domain/ib/order-wire'
import type { IbCycleRow, IbDelivery, IbLogLight, IbPlanPartName, IbPlanPrice, IbRepos, IbRunRow, NewIbDayLog } from '../src/domain/ib/repo-types'
import { orderDayPlan } from '../src/domain/ib/day-change'
import { ordersOf } from '../src/domain/ib/sent-orders'
import type { IbPlanDeps, IbViewDeps } from '../src/domain/ib/runs'
import type { IbFixDeps } from '../src/domain/ib/fix-day'
import { createApp } from '../src/http/app'
import { runIbMorning } from '../src/pipeline/ib-day'
import type { DayDeps } from '../src/pipeline/day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import type { IbWaitingSendDeps } from '../src/wire/ib-waiting-send'
import { json, loginAs, makeDeps } from './http-fakes'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

/**
 * The holding day (Global Constraints), nothing fixed yet; the price 101_000n is stored for today unless `premarket` is null. The other options go to
 * `ibDaySetup` (`crossCheck`, `send`, `allowedChatIds`, …). `plans` for the domain, `after` for the senders, `view` for the run page, `req` as in
 * `ib-http-fixture.ts`: the HTTP app over the same fakes, chats and clock. `at('HH:MM')` moves that clock (04:30 at first).
 * `chats.down = true` makes every Telegram send throw.
 */
export async function holdingDay(o: Partial<DayDeps> & { premarket?: bigint | null; held?: boolean } = {}) {
  const { premarket, held = true, ...over } = o
  let ms = nyInstant(IB_TODAY, '04:30') * 1000
  const now = () => new Date(ms)
  const at = (hhmm: string) => { ms = nyInstant(IB_TODAY, hhmm) * 1000 }
  const s = await ibDaySetup({ now, ...over }, premarket === undefined ? {} : { premarket })
  const { f, deps, runId } = s
  const chats = { down: false }
  const send = deps.send
  deps.send = async (chatId, text, extra) => {
    if (chats.down) throw new Error('chat down')
    await send(chatId, text, extra)
  }
  await seedCloses(f, 'TQQQ', [['2026-12-04', 100_000n], [IB_PREV, 100_000n]])
  if (held) await ibFill(f, runId, 'buy', 10, 100_000n, IB_PREV)
  if (premarket !== null) {
    await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: premarket ?? 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') })
  }
  const clock = () => Math.floor(ms / 1000)
  const plans: IbFixDeps & IbViewDeps = { repos: f.repos, get now() { return nyNowOf(deps) }, clock }
  const view: IbViewDeps = plans
  const after: IbWaitingSendDeps = {
    repos: f.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: 'en', today: deps.today, now, fetchPriceOfToday: deps.fetchPriceOfToday,
  }
  const app = createApp({
    ...makeDeps(f), today: deps.today, now, allowedChatIds: deps.allowedChatIds, send: deps.send, fetchPriceOfToday: deps.fetchPriceOfToday,
  })
  const auth = await loginAs(app)
  const req = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const res = await app.request(path, { method, headers: { ...json, ...auth }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
  const run = (await f.repos.ibRunRepo.get(runId))!
  return { ...s, run, plans, after, view, req, at, chats }
}

/** `holdingDay` after one `early` pass: both parts fixed at 04:30, one message sent. */
export const fixedDay: typeof holdingDay = async (o) => {
  const day = await holdingDay(o)
  await runIbMorning(day.deps, { kind: 'early' })
  return day
}

/**
 * The day fixed as the morning fixes it (both parts and the `morning` row) at `time` New York, nothing sent and its send turn let go.
 * Throws when the day is not fixed.
 */
export async function fixSent(repos: IbFixDeps['repos'], runId: number, day: ISODate = IB_TODAY, time = '04:30'): Promise<IbLoggedDay> {
  const answer = await fixDay(runId, day, () => 'en', { repos, now: nyNow(day, time) })
  if (answer.outcome !== 'fixed') throw new Error(`ib run ${runId}: ${day} is not fixed (${answer.outcome === 'blocked' ? answer.plan.blocked : answer.outcome})`)
  answer.turn.done()
  return answer
}

type SentRepos = Pick<IbRepos, 'ibDayLogRepo' | 'ibDayPlanRepo'>
interface SentDay {
  runId: number; tradeDate: ISODate
  /** Epoch seconds; 04:30 New York of the day when absent. */
  sentAt?: number
  /** 1 when absent. */
  cycleSeq?: number | null
  price?: IbPlanPrice | null; state?: Record<string, unknown>; delivery?: IbDelivery | null; engineVersion?: number
  /** '[]' when absent. */
  explainJson?: string
}

const textOf = (orders: readonly IbOrder[] | string): string => (typeof orders === 'string' ? orders : wire(orders.map(orderDto)))

async function insertParts(
  repos: SentRepos, i: SentDay, orders: string, parts: readonly (readonly [IbPlanPartName, string])[], named: 'limit' | 'both',
): Promise<number> {
  const cycleSeq = i.cycleSeq === undefined ? 1 : i.cycleSeq
  const stateJson = wire(i.state ?? (cycleSeq === null ? {} : { cycleSeq }))
  const at = i.sentAt ?? nyInstant(i.tradeDate, '04:30')
  const common = { runId: i.runId, tradeDate: i.tradeDate, stateJson, explainJson: i.explainJson ?? '[]', engineVersion: i.engineVersion ?? IB_ENGINE_VERSION }
  const id = await repos.ibDayPlanRepo.fix(
    parts.map(([part, ordersJson]) => ({ ...common, part, ordersJson, cycleSeq, price: i.price ?? null, fixedAt: at })),
    { ...common, kind: 'morning', ordersJson: orders, at, parts: named, delivery: i.delivery ?? null },
  )
  if (id === null) throw new Error(`ib run ${i.runId}: ${i.tradeDate} has its parts or a cancel mark`)
  return id
}

/**
 * What the morning writes: the `morning` log row and both parts; the log row's id. `orders`: the engine's orders, or a raw text for a day that
 * cannot be read, which goes whole into the close part.
 */
export function insertSentDay(repos: SentRepos, i: SentDay & { orders: readonly IbOrder[] | string }): Promise<number> {
  const split = typeof i.orders === 'string' ? null : splitOrders(i.orders)
  const limit = textOf(split?.limit ?? [])
  const close = textOf(split?.close ?? i.orders)
  return insertParts(repos, i, textOf(i.orders), [['limit', limit], ['close', close]], 'both')
}

/** The same with only the limit part. */
export function insertLimitOnly(repos: SentRepos, i: SentDay & { limit: readonly IbOrder[] }): Promise<number> {
  return insertParts(repos, i, textOf(i.limit), [['limit', textOf(i.limit)]], 'limit')
}

/** A `resend` row of `IB_TODAY` with the two parts it was sent from; `ordersJson` '[]' when absent. */
export async function insertResend(repos: SentRepos, runId: number, ordersJson = '[]'): Promise<void> {
  const id = await repos.ibDayLogRepo.insert({
    runId, tradeDate: IB_TODAY, kind: 'resend', stateJson: '{"cycleSeq":1}', ordersJson, explainJson: '[]', engineVersion: IB_ENGINE_VERSION,
  })
  await repos.ibDayPlanRepo.backfill(partsOfLogRow((await repos.ibDayLogRepo.get(runId, id))!, nyInstant(IB_TODAY, '04:30')))
}

const stateOf = (json: string): Record<string, unknown> | null => {
  try {
    const state: unknown = JSON.parse(json)
    return typeof state === 'object' && state !== null && !Array.isArray(state) ? (state as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The price of a part, from the `ref` of a logged state; the state keeps no moment for it. Null for a state with none. */
const priceOf = (state: Record<string, unknown>): IbPlanPrice | null => {
  const ref = state.ref as { price: string; source: IbPlanPrice['source'] } | null | undefined
  return ref ? { price: BigInt(ref.price), source: ref.source, at: null, candle: null } : null
}

/**
 * For a test that builds its log rows itself: the first `morning` or `resend` row of a day is written as the sent day (`insertSentDay`, so as a
 * `morning` row), with the row's orders, state, explanation, moment, delivery and engine version, and the price of the state's `ref`. Every other row goes into the log as it is: another kind, a
 * later row of a day that has its parts, and one whose state is not a JSON object.
 */
export async function insertLogRow(repos: SentRepos, row: NewIbDayLog): Promise<number> {
  const state = stateOf(row.stateJson)
  if ((row.kind !== 'morning' && row.kind !== 'resend') || state === null || (await repos.ibDayPlanRepo.forDates(row.runId, [row.tradeDate])).length > 0) return repos.ibDayLogRepo.insert(row)
  return insertSentDay(repos, {
    runId: row.runId, tradeDate: row.tradeDate, orders: ordersOf(row.ordersJson) ?? row.ordersJson, sentAt: row.at,
    cycleSeq: loggedSeq(row.stateJson), state, price: priceOf(state), delivery: row.delivery, engineVersion: row.engineVersion, explainJson: row.explainJson,
  })
}

/** The state the morning would store for the run's order day, as `plans` reads it. */
export async function stateOfDay(run: IbRunRow, plans: IbPlanDeps): Promise<Record<string, unknown>> {
  const { cycle, plan } = await orderDayPlan(run, plans)
  return JSON.parse(logRow('morning', run.id, cycle.seq, plan).stateJson)
}

/** `cycleDays` of `cycle` on what is stored from its start, read as the days route reads it; `lights` when the test cuts the log. */
export async function cycleDaysOf(
  repos: Pick<IbRepos, 'ibDayLogRepo' | 'ibDayPlanRepo' | 'ibDayCancelRepo'>, runId: number, parts: IbParts, cycle: IbCycleRow, lights?: readonly IbLogLight[],
) {
  const [rows, marks] = await Promise.all([repos.ibDayPlanRepo.listFrom(runId, cycle.startDate), repos.ibDayCancelRepo.listFrom(runId, cycle.startDate)])
  const stored = { plans: storedDaysOf(rows), cancelled: marks.map((m) => m.tradeDate) }
  return cycleDays(parts, lights ?? await repos.ibDayLogRepo.listLight(runId), stored, cycle)
}
