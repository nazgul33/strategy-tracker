import { describe, expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform } from '@st/brokers'
import { fakePlatform, makeFakeBroker, type FakeSeed } from '@st/brokers/fake'
import { brokerAccountIdOf, makeRunBrokerCreate, prepareBroker, RunBrokerRefusal } from '../src/domain/broker/run-broker'
import { sealAccount } from '../src/wire/broker/accounts-seal'
import { makeBrokerSessions, SecretsUnreadable, type BrokerSessions } from '../src/wire/broker/sessions'
import { BOX } from './broker-accounts-harness'
import { makeBrokerRepoFake, makeSymbolRepoFake } from './broker-fakes'

const SYMBOLS = {
  SOXL: { ticker: 'SOXL', orderExchange: '0066', priceExchange: 'AX' },
  TQQQ: { ticker: 'TQQQ', orderExchange: '0537', priceExchange: 'OQ' },
}

async function setup(seed: FakeSeed = {}) {
  const broker = makeFakeBroker({ symbols: SYMBOLS, ...seed })
  const accountRepo = makeBrokerRepoFake()
  const symbolRepo = makeSymbolRepoFake()
  const registry = makeRegistry([fakePlatform(broker), mpopPlatform])
  const sessions = makeBrokerSessions({
    repo: accountRepo, registry, box: BOX,
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => 1_800_000_000_000, sleep: async () => {}, log: () => {},
  })
  const id = await accountRepo.insert({
    nickname: 'Main US', platform: 'meritz', accountLast4: '7801',
    secretsEnc: await sealAccount(BOX, { accountNumber: '1234567801', credentials: { appKey: 'K', appSecret: 'S' } }),
    settings: { fields: { macAddress: 'M' }, secretKeys: ['appKey', 'appSecret'] },
  })
  const logs: string[] = []
  const check = makeRunBrokerCreate({ accountRepo, symbolRepo, sessions, registry, log: (l) => logs.push(l) })
  const throwing = (e: unknown) => makeRunBrokerCreate({
    accountRepo, symbolRepo, registry, log: (l) => logs.push(l), sessions: { session: async () => { throw e } } as unknown as BrokerSessions,
  })
  return { broker, accountRepo, symbolRepo, id, service: check, logs, throwing }
}

async function refusal(run: () => Promise<unknown>): Promise<RunBrokerRefusal> {
  try { await run() } catch (e) {
    expect(e).toBeInstanceOf(RunBrokerRefusal)
    return e as RunBrokerRefusal
  }
  throw new Error('expected a RunBrokerRefusal')
}

describe('run broker create', () => {
  test('brokerAccountIdOf: absent is undefined; 0, -1, 1.5 and "3" are refused 400', () => {
    expect(brokerAccountIdOf({})).toBeUndefined()
    expect(brokerAccountIdOf(null)).toBeUndefined()
    expect(brokerAccountIdOf({ brokerAccountId: 3 })).toBe(3)
    for (const bad of [0, -1, 1.5, '3', null, true]) {
      let err: unknown
      try { brokerAccountIdOf({ brokerAccountId: bad }) } catch (e) { err = e }
      expect(err).toBeInstanceOf(RunBrokerRefusal)
      expect([(err as RunBrokerRefusal).status, (err as RunBrokerRefusal).code]).toEqual([400, 'invalid brokerAccountId'])
    }
  })

  test('a known account and a resolvable ticker pass and cache the symbol', async () => {
    const { broker, symbolRepo, id, service } = await setup()
    await service.check(id, 'SOXL')
    await service.check(id, ' soxl ')
    expect(await symbolRepo.get('meritz', 'SOXL')).toMatchObject({ orderExchange: '0066', priceExchange: 'AX' })
    expect(broker.calls.filter((c) => c === 'resolve:SOXL')).toHaveLength(1)
  })

  test('an unknown or retired account is 404 broker-account-unknown', async () => {
    const { accountRepo, id, service } = await setup()
    const unknown = await refusal(() => service.check(99, 'SOXL'))
    expect([unknown.status, unknown.code]).toEqual([404, 'broker-account-unknown'])
    await accountRepo.retire(id)
    const retired = await refusal(() => service.check(id, 'SOXL'))
    expect([retired.status, retired.code]).toEqual([404, 'broker-account-unknown'])
  })

  test('an unresolvable ticker is 422 broker-ticker-unknown', async () => {
    const { symbolRepo, id, service } = await setup()
    const e = await refusal(() => service.check(id, 'NOPE'))
    expect([e.status, e.code]).toEqual([422, 'broker-ticker-unknown'])
    expect(await symbolRepo.get('meritz', 'NOPE')).toBeNull()
  })

  test('a session that cannot open or a resolve that throws is 502 broker-unreachable', async () => {
    const { broker, id, service } = await setup({ fail: 'unreachable' })
    const e = await refusal(() => service.check(id, 'SOXL'))
    expect([e.status, e.code]).toEqual([502, 'broker-unreachable'])
    broker.seed.fail = null
    await service.check(id, 'SOXL')
  })

  test('a failed check logs the failure kind, never the message, before the 502', async () => {
    const { id, service, logs } = await setup({ fail: 'unreachable' })
    await refusal(() => service.check(id, 'SOXL'))
    expect(logs).toEqual(['run create: broker check failed: unreachable'])
  })

  test('unreadable secrets are 502 and logged as secrets-unreadable; any other error is rethrown', async () => {
    const { id, throwing, logs } = await setup()
    const e = await refusal(() => throwing(new SecretsUnreadable()).check(id, 'SOXL'))
    expect([e.status, e.code]).toEqual([502, 'broker-unreachable'])
    expect(logs).toEqual(['run create: broker check failed: secrets-unreadable'])
    const boom = new TypeError('database exploded')
    await expect(throwing(boom).check(id, 'SOXL')).rejects.toBe(boom)
    expect(logs).toHaveLength(1)
  })

  test('a platform with no orders half is 503 broker-off', async () => {
    const { accountRepo, id, service } = await setup()
    const mpopId = await accountRepo.insert({ nickname: 'Odd', platform: 'mpop', accountLast4: '0000', secretsEnc: 'x', settings: { fields: {}, secretKeys: [] } })
    expect((await refusal(() => service.check(mpopId, 'SOXL'))).code).toBe('broker-off')
    expect(id).not.toBe(mpopId)
  })

  test('prepareBroker with no service and an account id is 503 broker-off; without an id it is undefined', async () => {
    const e = await refusal(() => prepareBroker(undefined, { brokerAccountId: 2 }, 'SOXL'))
    expect([e.status, e.code]).toEqual([503, 'broker-off'])
    expect(await prepareBroker(undefined, {}, 'SOXL')).toBeUndefined()
    const { id, service } = await setup()
    expect(await prepareBroker(service, { brokerAccountId: id }, 'TQQQ')).toBe(id)
  })
})
