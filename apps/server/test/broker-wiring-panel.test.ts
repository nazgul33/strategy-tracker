import { expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform } from '@st/brokers'
import { fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import { makeBrokerWiring, type BrokerWiringRepos } from '../src/wire/broker/wiring'
import { addBody } from './broker-accounts-harness'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos, fakeRunBrokerRepo, newOrder, T } from './broker-domain-fakes'
import { makeBrokerReadFake, makeBrokerRepoFake, makeSymbolRepoFake } from './broker-fakes'

async function setup(nowMs: number) {
  const brokerOrderRepo = fakeBrokerOrderRepo()
  const runBrokerRepo = fakeRunBrokerRepo([{
    runId: 1, name: 'TQQQ A', ticker: 'TQQQ', strategyKey: 'mean-reversion', status: 'active', level: 'manual', createdAt: T('2026-12-01T15:00:00Z'), accountId: 1,
  }])
  const repos: BrokerWiringRepos = {
    brokerAccountRepo: makeBrokerRepoFake(), brokerSymbolRepo: makeSymbolRepoFake(), brokerReadRepo: makeBrokerReadFake(), runBrokerRepo,
    brokerOrderRepo, brokerFillRepo: fakeBrokerFillRepo(), ...fakePendingRepos(),
    notificationRepo: { insert: async () => {} }, runRepo: { get: async () => null }, vrRunRepo: { get: async () => null }, ibRunRepo: { get: async () => null },
  }
  const wiring = makeBrokerWiring({
    repos, env: { brokerSecretKey: new Uint8Array(32).fill(9), telegram: null }, send: async () => {}, lang: () => 'en',
    registry: makeRegistry([fakePlatform(makeFakeBroker({ usdOrderable: 1n })), mpopPlatform]),
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => nowMs, sleep: async () => {},
  })
  await wiring.accounts.add(addBody())
  const id = await brokerOrderRepo.insert(newOrder({ runId: 1, status: 'filled', filledShares: 10 }))
  await brokerOrderRepo.update(id, { final: true })
  return { wiring, brokerOrderRepo }
}

test("the panel lists the latest session's orders on a Saturday and from 04:00 New York on Monday, not before", async () => {
  const listed = async (at: string) => (await (await setup(T(at))).wiring.panel!.panel(1))!.broker!.orders.map((o) => o.brokerOrderNo)
  expect(await listed('2026-12-19T17:00:00Z')).toEqual(['1741400'])
  expect(await listed('2026-12-21T08:59:00Z')).toEqual(['1741400'])
  expect(await listed('2026-12-21T09:00:00Z')).toEqual([])
})

test('an order for the next trading day that is final in the evening is in the panel before 04:00 New York', async () => {
  // 20:30 New York on Thursday 12-17; the order of `setup` is dated Friday 12-18.
  const { wiring, brokerOrderRepo } = await setup(T('2026-12-18T01:30:00Z'))
  for (const over of [
    { brokerOrderNo: '1741300', tradeDate: '2026-12-17', runId: 1 },
    { brokerOrderNo: '1741500', tradeDate: '2026-12-18', runId: null, route: 'none' as const },
  ]) await brokerOrderRepo.update(await brokerOrderRepo.insert(newOrder({ status: 'filled', ...over })), { final: true })
  const { orders } = (await wiring.panel!.panel(1))!.broker!
  expect(orders.map((o) => [o.brokerOrderNo, o.tradeDate, o.unrouted])).toEqual([
    ['1741400', '2026-12-18', false], ['1741300', '2026-12-17', false], ['1741500', '2026-12-18', true],
  ])
})
