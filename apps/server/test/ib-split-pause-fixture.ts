import { expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { createApp } from '../src/http/app'
import { loadIbDetail } from '../src/domain/ib/runs'
import { nyNowOf } from '../src/domain/ib/order-day'
import { todayEt } from '../src/domain/ny-time'
import { pauseRunOf, type SplitPauseRun } from '../src/domain/split-open'
import type { TodayAnswer } from '../src/domain/today-answer'
import { resumeRun, type SplitHooks } from '../src/wire/run-resume'
import { PREV, TODAY, splitEventsFixture } from './split-events-fixture'
import { json, loginAs, makeDeps } from './http-fakes'

export { PREV, PREV2, TODAY, TOMORROW } from './split-events-fixture'

export const SENT: TodayAnswer = { kind: 'sent', same: false }
export const TWO_FOR_ONE = { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 }

/**
 * An IB run on TQQQ that bought `shares` on 2027-01-05, behind the HTTP app with the clock at 10:45 New York of TODAY. The app's split hooks
 * record their calls in `calls`; `over` replaces what one does.
 */
export async function ibSplitWorld(o: { shares?: number; over?: Partial<SplitHooks> } = {}) {
  const x = await splitEventsFixture({ ib: true })
  const { w, deps, clock } = x
  const repos = w.repos

  async function holding(runId: number, shares: number) {
    if (shares > 0) {
      await repos.ibFillRepo.insert({ runId, side: 'buy', shares, price: 1_000_000n, fee: 0, filledOn: '2027-01-05', source: 'manual', orderKind: null, orderPrice: null })
    }
  }
  const run = x.runs.ib!
  await holding(run.id, o.shares ?? 30)

  /** Another IB run on the ticker, with as many shares. */
  async function sibling(name = 'ib-2', shares = o.shares ?? 30): Promise<SplitPauseRun> {
    const id = await repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 1_000_000), ticker: 'TQQQ', name, costPpm: 0, startDate: '2027-01-04' })
    await holding(id, shares)
    return (await pauseRunOf(repos, id))!
  }

  const calls: string[] = []
  const sent: string[] = []
  const splitHooks: SplitHooks = {
    look: async (ticker) => { calls.push(`look ${ticker}`); await o.over?.look?.(ticker) },
    sendToday: async (runId) => { calls.push(`sendToday ${runId}`); return (await o.over?.sendToday?.(runId)) ?? SENT },
  }
  const app = createApp({
    ...makeDeps(w.f), now: () => clock.at, today: () => todayEt(clock.at), splitHooks, send: async (_chat, text) => { sent.push(text) },
  })
  const auth = await loginAs(app)
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { ...json, ...auth }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
  const base = (id: number) => `/api/ib/runs/${id}`

  const ibRow = async (id: number) => (await repos.ibRunRepo.get(id))!
  const state = async (id: number) => { const r = await ibRow(id); return [r.status, r.pauseCause] }
  const openHolds = async (id: number) => (await x.holds(id)).filter((h) => h.toDate === null)
  const openEvents = async (id: number) => (await x.events(id)).filter((e) => e.closedAt === null)
  const detail = async (id: number) => loadIbDetail(await ibRow(id), { repos, now: nyNowOf(deps) })
  const books = async (id: number) => (await detail(id)).books
  const corrections = async (id: number) => (await repos.ibCorrectionRepo.listForRun(id)).map((c) => [c.kind, c.effectiveOn])
  const resume = (id: number) => resumeRun({ ...deps, splitHooks }, id)
  /** The 2:1 split dated `day` as the provider records it. */
  const record = (day = TODAY, numerator = 2, denominator = 1) => w.recorded(day, numerator, denominator)
  const jumpSeen = { splitTrigger: 'premarket', priceBefore: 1_201_000n, priceAfter: 604_000n }
  const missing = { effectiveOn: PREV, found: 'missing' as const, numerator: null, denominator: null, recorded: false, source: 'prices' as const, seen: null }

  return {
    x, w, deps, clock, run, sibling, calls, sent, splitHooks, req, base, ibRow, state, openHolds, openEvents, detail, books, corrections, resume, record,
    jumpSeen, missing,
  }
}
export type IbSplitWorld = Awaited<ReturnType<typeof ibSplitWorld>>

export const byOwner = { fromDate: TODAY, toDate: null, reason: 'owner' }
export const enter = (s: IbSplitWorld, id: number, body: Record<string, unknown> = TWO_FOR_ONE) => s.req('POST', `${s.base(id)}/splits`, body)
export const correct = (s: IbSplitWorld, id: number, body: Record<string, unknown>) => s.req('POST', `${s.base(id)}/corrections`, body)
export const remove = (s: IbSplitWorld, id: number, day = TODAY) => s.req('DELETE', `${s.base(id)}/splits/${day}`)
export const takeBack = async (s: IbSplitWorld, id: number) => {
  const answer = (await s.w.repos.ibCorrectionRepo.listForRun(id)).find((c) => c.kind === 'split')!
  expect(await s.req('DELETE', `${s.base(id)}/corrections/${answer.id}`)).toEqual({ status: 204, body: null })
}
export const markOf = (s: IbSplitWorld, id: number) => s.x.mark(id)

/** The run as a pause left it: paused by the app, with one open event of `found`. */
export async function expectStopped(s: IbSplitWorld, id: number, found: string, effectiveOn = TODAY) {
  expect(await s.state(id)).toEqual(['paused', 'split'])
  expect((await s.openEvents(id)).map((e) => [e.effectiveOn, e.found])).toEqual([[effectiveOn, found]])
}

/** Going on: active, nothing open, no hold left open. */
export async function expectGoing(s: IbSplitWorld, id: number) {
  expect(await s.state(id)).toEqual(['active', null])
  expect(await s.openEvents(id)).toEqual([])
  expect(await s.openHolds(id)).toEqual([])
}
