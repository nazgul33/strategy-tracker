// POST /api/ib/runs/:id/market-open and the detail's marketClosed.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createApp, type HttpDeps } from '../src/http/app'
import { runIbMorning } from '../src/pipeline/ib-day'
import { openMarket } from '../src/wire/ib-market-open'
import { json, loginAs, makeDeps } from './http-fakes'
import { silence } from './ib-day-fixture'
import { holdingDay } from './ib-plan-fixture'

const CLOSED = { agree: false, remoteOpen: false }

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** A closed holding day behind the app with `openMarket` wired; `over` changes the app's deps. */
async function setup(o: { premarket?: null; over?: Partial<HttpDeps> } = {}) {
  const d = await holdingDay({ crossCheck: async () => CLOSED, ...(o.premarket === null ? { premarket: null } : {}) })
  const app = createApp({
    ...makeDeps(d.f), today: d.deps.today, now: d.deps.now, allowedChatIds: d.deps.allowedChatIds, send: d.deps.send,
    openMarket: (runId) => openMarket(d.deps, runId), ...o.over,
  })
  const auth = await loginAs(app)
  const call = async (method: string, path: string, headers: Record<string, string> = auth) => {
    const res = await app.request(path, { method, headers: { ...json, ...headers } })
    return { status: res.status, body: await res.json() as any }
  }
  const press = (id: number | string = d.runId) => call('POST', `/api/ib/runs/${id}/market-open`)
  return { ...d, call, press }
}

describe('POST /api/ib/runs/:id/market-open', () => {
  test('sent, with the orders out', async () => {
    const s = await setup()
    expect(await s.press()).toEqual({ status: 200, body: { outcome: 'sent' } })
    expect(s.sent).toHaveLength(1)
  })

  test('no-orders for a blocked run', async () => {
    const s = await setup({ premarket: null })
    expect(await s.press()).toEqual({ status: 200, body: { outcome: 'no-orders' } })
  })

  test('not-needed for a paused run', async () => {
    const s = await setup()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await s.press()).toEqual({ status: 200, body: { outcome: 'not-needed' } })
    expect(s.sent).toEqual([])
  })

  test('404 for an unknown or unreadable id', async () => {
    const s = await setup()
    for (const id of [999, 'abc']) expect(await s.press(id)).toEqual({ status: 404, body: { error: 'not found' } })
  })

  test('401 without a session, and nothing is run', async () => {
    const s = await setup()
    expect((await s.call('POST', `/api/ib/runs/${s.runId}/market-open`, {})).status).toBe(401)
    expect(s.f.ib.plans).toEqual([])
  })

  test('503 off when openMarket is not wired', async () => {
    const s = await setup({ over: { openMarket: undefined } })
    expect(await s.press()).toEqual({ status: 503, body: { error: 'off' } })
  })

  test('the detail says marketClosed until the press', async () => {
    const s = await setup()
    await runIbMorning(s.deps, { kind: 'early' })
    const detail = async () => (await s.call('GET', `/api/ib/runs/${s.runId}`)).body.marketClosed
    expect(await detail()).toBe(true)
    await s.press()
    expect(await detail()).toBe(false)
  })
})
