import { expect } from 'bun:test'
import type { NewIbCorrection } from '../src/domain/ib/repo-types'
import { createApp } from '../src/http/app'
import { todayEt } from '../src/wire/deps'
import { makeFakes, makeDeps, loginAs, json } from './http-fakes'

/** The clock stands still at `nowIso` until `setNow` moves it, so no result depends on the real time. */
export async function ibSetup(nowIso: string, over: Partial<ReturnType<typeof makeDeps>> = {}) {
  const f = makeFakes()
  let at = nowIso
  const setNow = (iso: string) => { at = iso }
  const app = createApp({ ...makeDeps(f), ...over, now: () => new Date(at), today: () => todayEt(new Date(at)) })
  const auth = await loginAs(app)
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { ...json, ...auth }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
  return { f, app, auth, req, setNow }
}
export type IbSetup = Awaited<ReturnType<typeof ibSetup>>

export async function newIbRun(s: IbSetup, body: Record<string, unknown> = {}): Promise<number> {
  const res = await s.req('POST', '/api/ib/runs', { name: 'ib', ticker: 'TQQQ', poolCents: 200_000, ...body })
  expect(res.status).toBe(201)
  return res.body.id as number
}

const DAYS_PAGE = 100

/** Every daily log row of the run, newest id first, read through the cycle view's routes (the days of a cycle in pages of `DAYS_PAGE`). */
export async function listIbLog(req: IbSetup['req'], runId: number): Promise<any[]> {
  const rows: any[] = []
  for (const cycle of (await req('GET', `/api/ib/runs/${runId}/cycles`)).body) {
    for (let offset = 0, total = 1; offset < total; offset += DAYS_PAGE) {
      const { days, total: all } = (await req('GET', `/api/ib/runs/${runId}/cycles/${cycle.seq}/days?offset=${offset}&limit=${DAYS_PAGE}`)).body
      total = all
      for (const day of days) rows.push(...(await req('GET', `/api/ib/runs/${runId}/cycles/${cycle.seq}/days/${day.date}`)).body.rows)
    }
  }
  return rows.sort((a, b) => b.id - a.id)
}

export const seedIbFill = (s: IbSetup, runId: number, side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string, fee = 0) =>
  s.f.repos.ibFillRepo.insert({ runId, side, shares, price, fee, filledOn, source: 'manual', orderKind: null, orderPrice: null })

/** A correction stored through the repository, as one stored before this change: no route check runs. */
export const seedIbCorrection = (s: IbSetup, runId: number, c: { kind: 'cash' | 'manual' | 'none' | 'split'; effectiveOn: string } & Partial<NewIbCorrection>): Promise<number> =>
  s.f.repos.ibCorrectionRepo.insert({
    runId, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null, ...c,
  })

export const seedClose = (s: IbSetup, ticker: string, tradeDate: string, close: bigint) => s.f.repos.priceHistoryRepo.upsertMany([{ ticker, tradeDate, close }])

/** Moves cycle 1 back so a test can seed history before the day the run was created. */
export function startCycleOn(s: IbSetup, runId: number, date: string): void {
  s.f.ib.cycles.find((c) => c.runId === runId && c.seq === 1)!.startDate = date
}

export const TUE_AM = '2026-12-08T15:00:00Z'
export const BASE = { name: 'ib', ticker: 'TQQQ', poolCents: 200_000 }

export const settingsOf = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body.run
