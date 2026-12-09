import { expect } from 'bun:test'
import { enterIbSplit } from '../src/domain/ib/owner-split'
import { ibSetup, newIbRun, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'
import { nyNow } from './ny-now-fixture'

// Shared by the http-ib-owner-split*.test.ts files: one TQQQ run (or several) around a split of Tuesday 2026-12-08.
export const TUE_AM = '2026-12-08T15:00:00Z'
export const THU_AM = '2026-12-10T15:00:00Z'
export const DAY = '2026-12-08'
export const THREE_FOR_TWO = { effectiveOn: DAY, ratioNum: 3, ratioDen: 2 }
export const refused = (error: string) => ({ status: 422, body: { error } })
export const notFound = { status: 404, body: { error: 'not found' } }
export const gone = { status: 204, body: null }

export const enter = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/splits`, body)
export const remove = (s: IbSetup, id: number | string, day: string) => s.req('DELETE', `/api/ib/runs/${id}/splits/${day}`)
export const correct = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/corrections`, body)
export const take = (s: IbSetup, id: number, corrId: number) => s.req('DELETE', `/api/ib/runs/${id}/corrections/${corrId}`)
export const list = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}/corrections`)).body
export const detail = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
export const books = async (s: IbSetup, id: number) => (await detail(s, id)).books
export const fill = (s: IbSetup, id: number, side: 'buy' | 'sell', shares: number, filledOn = '2026-12-09') =>
  s.req('POST', `/api/ib/runs/${id}/fills`, { side, shares, price: '60', fee: '0', filledOn })
export const sell = (s: IbSetup, id: number, shares: number) => fill(s, id, 'sell', shares)
/** `enterIbSplit` itself, for what a route cannot show: the error that is thrown on. */
export const direct = async (s: IbSetup, id: number) =>
  enterIbSplit((await s.f.repos.ibRunRepo.get(id))!, THREE_FOR_TWO, { repos: s.f.repos, now: nyNow(DAY, '10:00') })
export const statusOf = (s: IbSetup, id: number) => s.f.ib.runs.find((r) => r.id === id)

/** A run on TQQQ whose cycle started 2026-12-01, with `shares` bought at 90.0000 on 2026-12-02. */
export async function addRun(s: IbSetup, shares: number, name = 'ib') {
  const id = await newIbRun(s, { name })
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', shares, 900_000n, '2026-12-02')
  return id
}

/** One run with 10 shares (unless told otherwise); Tuesday 2026-12-08, 10:00 New York. */
export async function position(shares = 10) {
  const s = await ibSetup(TUE_AM)
  return { s, id: await addRun(s, shares) }
}

export async function hold(s: IbSetup, id: number) {
  await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
  await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: DAY, toDate: null, reason: 'split-suspected' })
}

/** The run's answer to the split it entered is taken back, so the split is only assumed. */
export async function enteredAndTakenBack(s: IbSetup, id: number) {
  const corrId = (await enter(s, id, THREE_FOR_TWO)).body.id
  expect(await take(s, id, corrId)).toEqual(gone)
}
