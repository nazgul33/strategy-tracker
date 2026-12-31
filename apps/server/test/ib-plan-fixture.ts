import { nyNowOf } from '../src/domain/ib/order-day'
import type { IbPlanDeps, IbViewDeps } from '../src/domain/ib/runs'
import { createApp } from '../src/http/app'
import { runIbMorning } from '../src/pipeline/ib-day'
import type { DayDeps } from '../src/pipeline/day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import type { IbWaitingSendDeps } from '../src/wire/ib-waiting-send'
import { json, loginAs, makeDeps } from './http-fakes'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses } from './ib-day-fixture'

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
  const plans: IbPlanDeps & IbViewDeps = { repos: f.repos, get now() { return nyNowOf(deps) }, clock }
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
