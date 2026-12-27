import { expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform, type Platform } from '@st/brokers'
import { fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import { makeBrokerWiring, type BrokerWiringRepos } from '../src/wire/broker/wiring'
import type { AccountRun } from '../src/domain/broker/repo-types'
import { addBody } from './broker-accounts-harness'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos, fakeRunBrokerRepo } from './broker-domain-fakes'
import { makeBrokerReadFake, makeBrokerRepoFake, makeSymbolRepoFake } from './broker-fakes'
import { CHAT, run, SWEEP, SYMBOLS } from './broker-sweep-fixture'
import { deferred, tick } from './deferred'

const KEY = new Uint8Array(32).fill(9)
const OFF = 'Broker accounts are off: BROKER_SECRET_KEY is not set on the server.'

async function setup(opts: { key?: Uint8Array | null; runs?: (AccountRun & { accountId: number })[]; platform?: (inner: Platform) => Platform } = {}) {
  const runBrokerRepo = fakeRunBrokerRepo(opts.runs ?? [run(1, 'SOXL', 'value-rebalancing')])
  const notes: { runId: number | null; chatId: string; text: string }[] = []
  const readRepo = makeBrokerReadFake()
  const repos: BrokerWiringRepos = {
    brokerAccountRepo: makeBrokerRepoFake(), brokerSymbolRepo: makeSymbolRepoFake(), brokerReadRepo: readRepo, runBrokerRepo,
    brokerOrderRepo: fakeBrokerOrderRepo(), brokerFillRepo: fakeBrokerFillRepo(), ...fakePendingRepos(),
    notificationRepo: { insert: async (n) => { notes.push(n) } },
    runRepo: { get: async () => null }, vrRunRepo: { get: async () => null }, ibRunRepo: { get: async () => null },
  }
  const broker = makeFakeBroker({ symbols: SYMBOLS })
  const sent: [string, string][] = []
  const logs: string[] = []
  const inner = fakePlatform(broker)
  const key = opts.key === undefined ? KEY : opts.key
  const wiring = makeBrokerWiring({
    repos, env: { brokerSecretKey: key, telegram: { token: 't', allowedChatIds: [CHAT] } },
    send: async (chatId, text) => { sent.push([chatId, text]) }, lang: () => 'en',
    registry: makeRegistry([opts.platform ? opts.platform(inner) : inner, mpopPlatform]),
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => SWEEP, sleep: async () => {}, log: (l) => logs.push(l),
  })
  if (key !== null) await wiring.accounts.add(addBody())
  return { wiring, broker, repos, runBrokerRepo, readRepo, sent, notes, logs }
}

test('a refused login reaches the owner through the wiring', async () => {
  const s = await setup()
  s.broker.seed.fail = 'login'
  await s.wiring.jobs!.sweep('close')
  expect(s.sent).toHaveLength(1)
  expect(s.sent[0]![1]).toContain('cannot be read: login refused. Fills of run #1 SOXL are not arriving.')
  await s.wiring.stop()
})

test('a read that fails while the wiring stops tells nobody', async () => {
  const gate = deferred()
  const s = await setup({
    platform: (inner) => ({
      info: inner.info,
      open: (account, deps) => {
        const session = inner.open!(account, deps)
        return { ...session, todayOrders: async () => { await gate.promise; throw new Error('closed under it') } }
      },
    }),
  })
  s.wiring.start()
  await tick(10)
  const stopped = s.wiring.stop()
  await tick(10)
  gate.release()
  await stopped
  expect(s.logs).toContain('account 1: sweep failed: Error')
  expect(s.sent).toEqual([])
  expect(s.readRepo.rows.size).toBe(0)
})

test('without a key, a start says once that the fills of the open account runs do not arrive', async () => {
  const s = await setup({
    key: null,
    runs: [run(2, 'TQQQ', 'mean-reversion', { status: 'paused' }, 2), run(1, 'SOXL', 'value-rebalancing'), run(3, 'SOXL', 'value-rebalancing', { status: 'closed' })],
  })
  s.wiring.start()
  await s.wiring.stop()
  const text = `${OFF} Fills of runs #1 SOXL, #2 TQQQ are not arriving.`
  expect(s.sent).toEqual([[CHAT, text]])
  expect(s.notes).toEqual([{ runId: null, chatId: CHAT, text }])
})

test('without a key and with no open account run, a start says nothing', async () => {
  for (const runs of [[], [run(1, 'SOXL', 'value-rebalancing', { status: 'closed' })]]) {
    const s = await setup({ key: null, runs })
    s.wiring.start()
    await s.wiring.stop()
    expect(s.sent).toEqual([])
    expect(s.notes).toEqual([])
  }
})

test('without a key, a start never rejects when the runs cannot be read', async () => {
  const s = await setup({ key: null })
  s.runBrokerRepo.liveAccountIds = async () => { throw new Error('secret-detail') }
  s.wiring.start()
  await s.wiring.stop()
  expect(s.logs).toEqual(['broker-off notice failed: Error'])
  expect(s.sent).toEqual([])
})
