import { describe, expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform, type PlatformSession } from '@st/brokers'
import { fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import { makeBrokerSessions } from '../src/wire/broker/sessions'
import { sealAccount } from '../src/wire/broker/accounts-seal'
import { BOX } from './broker-accounts-harness'
import { makeBrokerRepoFake } from './broker-fakes'

async function setup() {
  const broker = makeFakeBroker({ usdOrderable: 5n })
  const repo = makeBrokerRepoFake()
  const lines: string[] = []
  const secretsEnc = await sealAccount(BOX, { accountNumber: '12345678', credentials: { appKey: 'K', appSecret: 'S' } })
  const rows = []
  for (const nickname of ['A', 'B']) {
    const id = await repo.insert({ nickname, platform: 'meritz', accountLast4: '5678', secretsEnc, settings: { fields: { macAddress: 'M' }, secretKeys: ['appKey', 'appSecret'] } })
    rows.push((await repo.get(id))!)
  }
  const sessions = makeBrokerSessions({
    repo, registry: makeRegistry([fakePlatform(broker), mpopPlatform]), box: BOX,
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => 1_800_000_000_000, sleep: async () => {}, log: (l) => { lines.push(l) },
  })
  return { broker, lines, sessions, rows }
}

describe('broker sessions: close', () => {
  test('drop closes the cached session', async () => {
    const { broker, sessions, rows } = await setup()
    await (await sessions.session(rows[0]!)).check()
    await sessions.drop(rows[0]!.id)
    expect(broker.calls.at(-1)).toBe('close')
    expect(broker.calls.filter((c) => c === 'close')).toHaveLength(1)
  })

  test('drop of an account with no session, or of a session that failed to open, closes nothing', async () => {
    const { broker, sessions, rows } = await setup()
    await sessions.drop(rows[0]!.id)
    expect(broker.calls).toEqual([])
  })

  test('a close that throws is logged and does not reject', async () => {
    const { broker, lines, sessions, rows } = await setup()
    const session = await sessions.session(rows[0]!)
    ;(session as PlatformSession).close = async () => { throw new Error('socket gone') }
    await sessions.drop(rows[0]!.id)
    expect(broker.calls).toEqual([])
    expect(lines).toEqual([`account ${rows[0]!.id}: close failed: Error`])
  })

  test('two concurrent session() calls open once', async () => {
    const { broker, sessions, rows } = await setup()
    const [a, b] = await Promise.all([sessions.session(rows[0]!), sessions.session(rows[0]!)])
    expect(a).toBe(b)
    expect(broker.opened).toHaveLength(1)
  })

  test('a drop that lands while a session is still opening closes it once it has opened', async () => {
    const { broker, sessions, rows } = await setup()
    const opening = sessions.session(rows[0]!)
    await sessions.drop(rows[0]!.id)
    await opening
    expect(broker.calls.filter((c) => c === 'close')).toHaveLength(1)
  })

  test('closeAll closes every open session', async () => {
    const { broker, sessions, rows } = await setup()
    await sessions.session(rows[0]!)
    await sessions.session(rows[1]!)
    await sessions.closeAll()
    expect(broker.calls.filter((c) => c === 'close')).toHaveLength(2)
    await sessions.closeAll()
    expect(broker.calls.filter((c) => c === 'close')).toHaveLength(2)
  })
})
