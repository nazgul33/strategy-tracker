import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import type { AnswerOutcome } from '../src/domain/broker/routing'
import type { RunBrokerWire } from '../src/domain/broker/run-broker-wire'
import type { BrokerPanel } from '../src/wire/broker/panel'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'

const WIRE: RunBrokerWire = {
  account: { id: 1, nickname: 'main', platform: 'meritz', accountLast4: '1234' }, level: 'manual', live: 'up', day: '2026-12-21',
  orders: [{ id: 5, brokerOrderNo: '0001', tradeDate: '2026-12-21', side: 'buy', type: 'limit', price: 200000n, shares: 3, filledShares: 0, status: 'open', origin: 'owner', placedAt: '2026-12-21 14:30:00', unrouted: false }],
  reservations: [], asks: [],
}

function fakePanel(outcomes: AnswerOutcome[] = []) {
  const calls: unknown[][] = []
  const panel: BrokerPanel = {
    async panel(runId) { return runId === 1 ? { broker: WIRE } : runId === 2 ? { broker: null } : null },
    async answer(...args) { calls.push(args); return outcomes.shift() ?? { kind: 'no-ask' } },
    async routeInfo() { return null },
  }
  return { panel, calls }
}

async function setup(panel: BrokerPanel | null) {
  const app = createApp({ ...makeDeps(makeFakes()), ...(panel === null ? {} : { brokerPanel: panel }) })
  const headers = await loginAs(app)
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { ...json, ...headers }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
  return { app, call }
}

describe('GET /api/runs/:id/broker', () => {
  test('answers the panel, { broker: null } for an mPOP run and 404 for an unknown run', async () => {
    const { call } = await setup(fakePanel().panel)
    const ok = await call('GET', '/api/runs/1/broker')
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { broker: { level: string } }).broker.level).toBe('manual')
    const mpop = await call('GET', '/api/runs/2/broker')
    expect([mpop.status, await mpop.json()]).toEqual([200, { broker: null }])
    const none = await call('GET', '/api/runs/9/broker')
    expect([none.status, await none.json()]).toEqual([404, { error: 'not found' }])
    expect((await call('GET', '/api/runs/x/broker')).status).toBe(400)
  })

  test('answers { broker: null } when no panel is wired', async () => {
    const { call, app } = await setup(null)
    const res = await call('GET', '/api/runs/7/broker')
    expect([res.status, await res.json()]).toEqual([200, { broker: null }])
    expect((await app.request('/api/runs/7/broker')).status).toBe(401)
  })

  test('prices go out as myriadths strings', async () => {
    const { call } = await setup(fakePanel().panel)
    const body = (await (await call('GET', '/api/runs/1/broker')).json()) as { broker: { orders: { price: string }[] } }
    expect(body.broker.orders[0]!.price).toBe('200000')
  })
})

describe('POST /api/runs/:id/broker/asks/:orderId', () => {
  test('{ to: run } answers 200 with answered now, and again with answered before', async () => {
    const { panel, calls } = fakePanel([{ kind: 'now', route: 'run', runId: 1, written: 2 }, { kind: 'before', route: 'run', runId: 1 }])
    const { call } = await setup(panel)
    const a = await call('POST', '/api/runs/1/broker/asks/5', { to: 'run' })
    expect([a.status, await a.json()]).toEqual([200, { answered: 'now', route: 'run', runId: 1 }])
    const b = await call('POST', '/api/runs/1/broker/asks/5', { to: 'run' })
    expect([b.status, await b.json()]).toEqual([200, { answered: 'before', route: 'run', runId: 1 }])
    expect(calls[0]).toEqual([1, 5, { route: 'run', runId: 1 }])
  })

  test('{ to: personal } answers with a null run id', async () => {
    const { panel, calls } = fakePanel([{ kind: 'now', route: 'personal' }])
    const { call } = await setup(panel)
    const res = await call('POST', '/api/runs/1/broker/asks/5', { to: 'personal' })
    expect([res.status, await res.json()]).toEqual([200, { answered: 'now', route: 'personal', runId: null }])
    expect(calls[0]).toEqual([1, 5, { route: 'personal' }])
  })

  test('refuses a bad to with 400 invalid to, a bad id with 400, a stale answer with 409 route-stale and an unknown ask with 404', async () => {
    const { panel } = fakePanel([{ kind: 'stale' }, { kind: 'no-ask' }])
    const { call } = await setup(panel)
    for (const body of [{ to: 'x' }, {}, null, 'nope']) {
      const res = await call('POST', '/api/runs/1/broker/asks/5', body)
      expect([res.status, await res.json()]).toEqual([400, { error: 'invalid to' }])
    }
    expect((await call('POST', '/api/runs/1/broker/asks/5', '{bad')).status).toBe(400)
    expect((await call('POST', '/api/runs/0/broker/asks/5', { to: 'run' })).status).toBe(400)
    expect((await call('POST', '/api/runs/1/broker/asks/abc', { to: 'run' })).status).toBe(400)
    const stale = await call('POST', '/api/runs/1/broker/asks/5', { to: 'run' })
    expect([stale.status, await stale.json()]).toEqual([409, { error: 'route-stale' }])
    const none = await call('POST', '/api/runs/1/broker/asks/5', { to: 'run' })
    expect([none.status, await none.json()]).toEqual([404, { error: 'not found' }])
  })

  test('answers 404 not found without a panel', async () => {
    const { call } = await setup(null)
    const res = await call('POST', '/api/runs/1/broker/asks/5', { to: 'run' })
    expect([res.status, await res.json()]).toEqual([404, { error: 'not found' }])
  })
})
