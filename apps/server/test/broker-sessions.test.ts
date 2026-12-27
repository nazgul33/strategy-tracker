import { describe, expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform, type PlatformSession } from '@st/brokers'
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
  const rows: BrokerAccountRow[] = []
  for (const nickname of ['A', 'B']) {
    const id = await repo.insert({ nickname, platform: 'meritz', accountLast4: '5678', secretsEnc, settings: { fields: { macAddress: 'M' }, secretKeys: ['appKey', 'appSecret'] } })
    rows.push((await repo.get(id))!)
  }
  const sessions = makeBrokerSessions({
    repo, registry: makeRegistry([fakePlatform(broker), mpopPlatform]), box,
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => 1_800_000_000_000, sleep: async () => {}, log: (l) => { lines.push(l) },
  })
  return { broker, repo, lines, sessions, row: rows[0]!, other: rows[1]! }
}

describe('broker sessions', () => {
  test('one session for each account until drop, two concurrent calls opening once, with the merged credentials', async () => {
    const { broker, sessions, row } = await setup()
    const [a, b] = await Promise.all([sessions.session(row), sessions.session(row)])
    expect(b).toBe(a)
    expect(await sessions.session(row)).toBe(a)
    expect(broker.opened).toEqual([{ accountNumber: '12345678', credentials: { macAddress: 'M', appKey: 'K', appSecret: 'S' } }])
    sessions.drop(row.id)
    expect(await sessions.session(row)).not.toBe(a)
    expect(broker.opened).toHaveLength(2)
  })

  test('its token store is the account token store', async () => {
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

  test('a removed account and a platform with no orders half open no session', async () => {
    const { broker, repo, sessions, row } = await setup()
    await expect(sessions.session({ ...row, platform: 'mpop' })).rejects.toThrow('platform mpop has no orders half')
    await repo.remove(row.id)
    await expect(sessions.session(row)).rejects.toThrow('account is gone')
    expect(broker.opened).toEqual([])
  })
})

describe('broker sessions: close', () => {
  test('drop closes the cached session, and closes nothing for an account with none', async () => {
    const { broker, sessions, row } = await setup()
    await sessions.drop(row.id)
    expect(broker.calls).toEqual([])
    await (await sessions.session(row)).check()
    await sessions.drop(row.id)
    expect(broker.calls.at(-1)).toBe('close')
    expect(broker.calls.filter((c) => c === 'close')).toHaveLength(1)
  })

  test('a close that throws is logged and does not reject', async () => {
    const { broker, lines, sessions, row } = await setup()
    const session = await sessions.session(row)
    ;(session as PlatformSession).close = async () => { throw new Error('socket gone') }
    await sessions.drop(row.id)
    expect(broker.calls).toEqual([])
    expect(lines).toEqual([`account ${row.id}: close failed: Error`])
  })

  test('a drop that lands while a session is still opening closes it once it has opened', async () => {
    const { broker, sessions, row } = await setup()
    const opening = sessions.session(row)
    await sessions.drop(row.id)
    await opening
    expect(broker.calls.filter((c) => c === 'close')).toHaveLength(1)
  })

  test('closeAll closes every open session', async () => {
    const { broker, sessions, row, other } = await setup()
    await sessions.session(row)
    await sessions.session(other)
    await sessions.closeAll()
    expect(broker.calls.filter((c) => c === 'close')).toHaveLength(2)
    await sessions.closeAll()
    expect(broker.calls.filter((c) => c === 'close')).toHaveLength(2)
  })
})
