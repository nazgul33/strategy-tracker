import { describe, expect, spyOn, test } from 'bun:test'
import { makeRegistry, mpopPlatform } from '@st/brokers'
import { fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import { makeBrokerWiring, type BrokerWiringRepos } from '../src/wire/broker/wiring'
import { addBody } from './broker-accounts-harness'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos } from './broker-domain-fakes'
import { makeBrokerReadFake, makeBrokerRepoFake, makeSymbolRepoFake } from './broker-fakes'

const KEY = new Uint8Array(32).fill(9)
const KEY_B64 = Buffer.from(KEY).toString('base64')

function setup(key: Uint8Array | null, log?: (l: string) => void) {
  const repos: BrokerWiringRepos = {
    brokerAccountRepo: makeBrokerRepoFake(), brokerSymbolRepo: makeSymbolRepoFake(), brokerReadRepo: makeBrokerReadFake(),
    runBrokerRepo: {
      get: async () => null, runsOnAccount: async () => [], accountRuns: async () => new Map(), liveAccountIds: async () => [], accountHasRecords: async () => false,
    },
    brokerOrderRepo: fakeBrokerOrderRepo(), brokerFillRepo: fakeBrokerFillRepo(), ...fakePendingRepos(),
    notificationRepo: { insert: async () => {} }, runRepo: { get: async () => null }, vrRunRepo: { get: async () => null }, ibRunRepo: { get: async () => null },
  }
  const broker = makeFakeBroker({ usdOrderable: 1n })
  const wiring = makeBrokerWiring({
    repos, env: { brokerSecretKey: key, telegram: null }, send: async () => {}, lang: () => 'en',
    registry: makeRegistry([fakePlatform(broker), mpopPlatform]),
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: Date.now, sleep: async () => {},
    ...(log ? { log } : {}),
  })
  return { wiring, repos }
}

describe('broker wiring', () => {
  test('no key means no runCreate and accounts not storable', async () => {
    const { wiring } = setup(null)
    expect(wiring.runCreate).toBeUndefined()
    expect(wiring.accounts.storable).toBe(false)
    expect(wiring.accounts.sessions).toBeNull()
  })

  test('a key gives a run check over the accounts sessions', async () => {
    const { wiring } = setup(KEY)
    expect(wiring.accounts.storable).toBe(true)
    expect(wiring.runCreate).toBeDefined()
    const added = await wiring.accounts.add(addBody())
    await expect(wiring.runCreate!.check(added.id, 'SOXL')).rejects.toMatchObject({ status: 422, code: 'broker-ticker-unknown' })
  })

  test('the wiring never logs the env', async () => {
    const lines: string[] = []
    const spy = spyOn(console, 'log').mockImplementation((...a: unknown[]) => { lines.push(a.join(' ')) })
    const { wiring } = setup(KEY)
    const logged: string[] = []
    const { wiring: wired } = setup(KEY, (l) => { logged.push(l) })
    for (const w of [wiring, wired]) {
      const added = await w.accounts.add(addBody())
      await w.accounts.test(added.id)
      await w.accounts.remove(added.id)
    }
    spy.mockRestore()
    const all = [...lines, ...logged]
    expect(all.length).toBeGreaterThan(0)
    for (const l of all) {
      expect(l).not.toContain(KEY_B64)
      expect(l).not.toContain('brokerSecretKey')
    }
  })
})
