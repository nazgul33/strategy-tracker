import { describe, expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform } from '@st/brokers'
import { fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import { createApp } from '../src/http/app'
import { makeRunBrokerCreate, type RunBrokerCreate } from '../src/domain/broker/run-broker'
import { makeBrokerSessions } from '../src/wire/broker/sessions'
import { sealAccount } from '../src/wire/broker/accounts-seal'
import { BOX } from './broker-accounts-harness'
import { makeBrokerRepoFake, makeSymbolRepoFake } from './broker-fakes'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'

const BODIES = {
  '/api/mr/runs': { name: 'mr', ticker: 'SOXL', costPpm: 100, poolCents: 100_000 },
  '/api/vr/runs': { name: 'vr', ticker: 'SOXL', cashCents: 1_000_000 },
  '/api/ib/runs': { name: 'ib', ticker: 'SOXL', poolCents: 200_000 },
} as const

async function setup(withService = true) {
  const broker = makeFakeBroker({ symbols: { SOXL: { ticker: 'SOXL', orderExchange: '0066', priceExchange: 'AX' } } })
  const accountRepo = makeBrokerRepoFake()
  const registry = makeRegistry([fakePlatform(broker), mpopPlatform])
  const sessions = makeBrokerSessions({
    repo: accountRepo, registry, box: BOX,
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => 1_800_000_000_000, sleep: async () => {}, log: () => {},
  })
  const accountId = await accountRepo.insert({
    nickname: 'Main US', platform: 'meritz', accountLast4: '7801',
    secretsEnc: await sealAccount(BOX, { accountNumber: '1234567801', credentials: { appKey: 'K', appSecret: 'S' } }),
    settings: { fields: { macAddress: 'M' }, secretKeys: ['appKey', 'appSecret'] },
  })
  const runBroker: RunBrokerCreate = makeRunBrokerCreate({ accountRepo, symbolRepo: makeSymbolRepoFake(), sessions, registry, log: () => {} })
  const f = makeFakes()
  const seen: { route: string; brokerAccountId: number | undefined }[] = []
  for (const [route, repo] of [['mr', f.repos.runRepo], ['vr', f.repos.vrRunRepo], ['ib', f.repos.ibRunRepo]] as const) {
    const target = repo as unknown as { create: (input: { brokerAccountId?: number }) => Promise<number> }
    const create = target.create.bind(repo)
    target.create = async (input) => { seen.push({ route, brokerAccountId: input.brokerAccountId }); return create(input) }
  }
  const app = createApp({ ...makeDeps(f), ...(withService ? { runBroker } : {}) })
  const auth = { ...json, ...(await loginAs(app)) }
  const post = async (path: string, body: Record<string, unknown>) => {
    const res = await app.request(path, { method: 'POST', headers: auth, body: JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  return { broker, accountId, seen, post }
}

describe('POST create routes with a broker account', () => {
  test('each create route writes the account id it was given', async () => {
    const { accountId, seen, post } = await setup()
    for (const [path, body] of Object.entries(BODIES)) expect((await post(path, { ...body, brokerAccountId: accountId })).status).toBe(201)
    expect(seen).toEqual([
      { route: 'mr', brokerAccountId: accountId }, { route: 'vr', brokerAccountId: accountId }, { route: 'ib', brokerAccountId: accountId },
    ])
  })

  test('each create route refuses before writing', async () => {
    const { accountId, seen, post } = await setup()
    for (const [path, body] of Object.entries(BODIES)) {
      const res = await post(path, { ...body, ticker: 'NOPE', brokerAccountId: accountId })
      expect([res.status, res.body]).toEqual([422, { error: 'broker-ticker-unknown' }])
    }
    const unknown = await post('/api/mr/runs', { ...BODIES['/api/mr/runs'], brokerAccountId: 99 })
    expect([unknown.status, unknown.body]).toEqual([404, { error: 'broker-account-unknown' }])
    const bad = await post('/api/vr/runs', { ...BODIES['/api/vr/runs'], brokerAccountId: '1' })
    expect([bad.status, bad.body]).toEqual([400, { error: 'invalid brokerAccountId' }])
    expect(seen).toEqual([])
  })

  test('an unreachable account is 502 and writes nothing', async () => {
    const { broker, accountId, seen, post } = await setup()
    broker.seed.fail = 'unreachable'
    const res = await post('/api/ib/runs', { ...BODIES['/api/ib/runs'], brokerAccountId: accountId })
    expect([res.status, res.body]).toEqual([502, { error: 'broker-unreachable' }])
    expect(seen).toEqual([])
  })

  test('with no service an account run is 503 broker-off', async () => {
    const { accountId, seen, post } = await setup(false)
    for (const [path, body] of Object.entries(BODIES)) {
      const res = await post(path, { ...body, brokerAccountId: accountId })
      expect([res.status, res.body]).toEqual([503, { error: 'broker-off' }])
    }
    expect(seen).toEqual([])
  })

  test('a create with no brokerAccountId is unchanged: no service call is made', async () => {
    const { broker, seen, post } = await setup()
    for (const [path, body] of Object.entries(BODIES)) expect((await post(path, { ...body })).status).toBe(201)
    expect(seen.map((s) => s.brokerAccountId)).toEqual([undefined, undefined, undefined])
    expect(broker.calls).toEqual([])
    expect(broker.opened).toEqual([])
  })
})
