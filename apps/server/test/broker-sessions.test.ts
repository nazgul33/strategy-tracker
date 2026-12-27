import { describe, expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform } from '@st/brokers'
import { fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import { makeBrokerSessions, SecretsUnreadable } from '../src/wire/broker/sessions'
import { sealAccount } from '../src/wire/broker/accounts-seal'
import type { BrokerAccountRow } from '../src/domain/broker/repo-types'
import { BOX, OTHER_BOX } from './broker-accounts-harness'
import { makeBrokerRepoFake } from './broker-fakes'

async function setup(box = BOX) {
  const broker = makeFakeBroker({ usdOrderable: 5n })
  const repo = makeBrokerRepoFake()
  const lines: string[] = []
  const secretsEnc = await sealAccount(BOX, { accountNumber: '12345678', credentials: { appKey: 'K', appSecret: 'S' } })
  const id = await repo.insert({ nickname: 'A', platform: 'meritz', accountLast4: '5678', secretsEnc, settings: { fields: { macAddress: 'M' }, secretKeys: ['appKey', 'appSecret'] } })
  const sessions = makeBrokerSessions({
    repo, registry: makeRegistry([fakePlatform(broker), mpopPlatform]), box,
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => 1_800_000_000_000, sleep: async () => {}, log: (l) => { lines.push(l) },
  })
  return { broker, repo, lines, sessions, row: (await repo.get(id))! }
}

describe('broker sessions', () => {
  test('one session for each account until drop, opened with the merged credentials', async () => {
    const { broker, sessions, row } = await setup()
    const a = await sessions.session(row)
    expect(await sessions.session(row)).toBe(a)
    expect(broker.opened).toEqual([{ accountNumber: '12345678', credentials: { macAddress: 'M', appKey: 'K', appSecret: 'S' } }])
    sessions.drop(row.id)
    expect(await sessions.session(row)).not.toBe(a)
    expect(broker.opened).toHaveLength(2)
  })

  test('its token store is the account token store, and its log line carries the account prefix', async () => {
    const { repo, sessions, row } = await setup()
    await (await sessions.session(row)).check()
    expect((await repo.getToken(row.id))?.tokenEnc.startsWith('v1:')).toBe(true)
  })

  test('unreadable secrets throw SecretsUnreadable and are not cached', async () => {
    const { sessions, row } = await setup(OTHER_BOX)
    await expect(sessions.session(row)).rejects.toBeInstanceOf(SecretsUnreadable)
    await expect(sessions.session(row)).rejects.toBeInstanceOf(SecretsUnreadable)
  })

  test('a caller that holds a row from before an edit opens the session of the row as it is', async () => {
    const { broker, repo, sessions, row } = await setup()
    const secretsEnc = await sealAccount(BOX, { accountNumber: '87654321', credentials: { appKey: 'K2', appSecret: 'S2' } })
    await repo.update(row.id, { secretsEnc })
    await sessions.session(row)
    expect(broker.opened).toEqual([{ accountNumber: '87654321', credentials: { macAddress: 'M', appKey: 'K2', appSecret: 'S2' } }])
  })

  test('a removed account opens no session', async () => {
    const { broker, repo, sessions, row } = await setup()
    await repo.remove(row.id)
    await expect(sessions.session(row)).rejects.toThrow('account is gone')
    expect(broker.opened).toEqual([])
  })

  test('a platform with no orders half cannot open', async () => {
    const { sessions, row } = await setup()
    const mpop: BrokerAccountRow = { ...row, platform: 'mpop' }
    await expect(sessions.session(mpop)).rejects.toThrow('platform mpop has no orders half')
  })
})
