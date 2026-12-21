import { expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform, type Platform, type WebSocketCtor } from '@st/brokers'
import { fakeDropStreams, fakeFill, fakeNotice, fakeOwnerOrder, fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import { makeBrokerWiring, runtimeWebSocket, type BrokerWiringRepos } from '../src/wire/broker/wiring'
import { addBody } from './broker-accounts-harness'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos, fakeRunBrokerRepo } from './broker-domain-fakes'
import { makeBrokerRepoFake, makeSymbolRepoFake } from './broker-fakes'
import { run, soxl, SOXL_FILL, SWEEP, SYMBOLS } from './broker-sweep-fixture'
import { tick } from './deferred'

const KEY = new Uint8Array(32).fill(9)

/** The fake platform with a stream that never reports `up`, as a socket that never opens. */
const silentPlatform = (broker: ReturnType<typeof makeFakeBroker>): Platform => {
  const inner = fakePlatform(broker)
  return {
    info: inner.info,
    open: (account, deps) => {
      const session = inner.open!(account, deps)
      return { ...session, ...(session.notices ? { notices: () => ({ close: async () => {} }) } : {}) }
    },
  }
}

async function setup(opts: { webSocket?: boolean; silent?: boolean } = {}) {
  const runBrokerRepo = fakeRunBrokerRepo([run(1, 'SOXL', 'value-rebalancing')])
  const pending = fakePendingRepos()
  const repos: BrokerWiringRepos = {
    brokerAccountRepo: makeBrokerRepoFake(), brokerSymbolRepo: makeSymbolRepoFake(), runBrokerRepo,
    brokerOrderRepo: fakeBrokerOrderRepo(), brokerFillRepo: fakeBrokerFillRepo(), ...pending,
    notificationRepo: { insert: async () => {} },
    runRepo: { get: async () => null }, vrRunRepo: { get: async (id: number) => (id === 1 ? { id } : null) }, ibRunRepo: { get: async () => null },
  }
  const broker = makeFakeBroker({ symbols: SYMBOLS })
  const logs: string[] = []
  const wiring = makeBrokerWiring({
    repos, env: { brokerSecretKey: KEY, telegram: null }, send: async () => {}, lang: () => 'en',
    registry: makeRegistry([opts.silent ? silentPlatform(broker) : fakePlatform(broker), mpopPlatform]),
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => SWEEP, sleep: async () => {},
    log: (l) => logs.push(l),
    ...(opts.webSocket === false ? {} : { WebSocket: class {} as unknown as WebSocketCtor }),
  })
  const added = await wiring.accounts.add(addBody())
  expect(added.id).toBe(1)
  return { wiring, broker, repos, pending, logs }
}

const liveOf = async (w: Awaited<ReturnType<typeof setup>>['wiring']) => (await w.panel.panel(1))!.broker!.live

test('fills reach Pending through the sweeps when the stream never connects', async () => {
  const { wiring, broker, pending } = await setup({ silent: true })
  fakeOwnerOrder(broker, soxl)
  fakeFill(broker, '1741315', SOXL_FILL, 300n)
  expect(await wiring.jobs!.sweep('close')).toBe('1 accounts, 1 orders final, 1 fills waiting, 0 asks')
  expect(pending.vr).toHaveLength(1)
  expect(await liveOf(wiring)).toBe('down')
  await wiring.stop()
})

test('the panel reports the live state', async () => {
  const { wiring, broker } = await setup()
  expect(await liveOf(wiring)).toBe('up')
  expect(broker.streams).toHaveLength(1)
  fakeDropStreams(broker)
  expect(await liveOf(wiring)).toBe('down')
  await wiring.stop()
  expect(await liveOf(wiring)).toBe('off')
})

test('the panel reports off without a WebSocket', async () => {
  const { wiring, broker } = await setup({ webSocket: false })
  expect(await liveOf(wiring)).toBe('off')
  expect(broker.streams).toHaveLength(0)
})

test('a sweep ends by opening the streams of the accounts runs name, and start does it without waiting for the sweep', async () => {
  const { wiring, broker } = await setup()
  await wiring.jobs!.sweep('close')
  expect(broker.streams).toHaveLength(1)
  await wiring.stop()

  const second = await setup()
  second.wiring.start()
  await tick()
  expect(second.broker.streams).toHaveLength(1)
  await second.wiring.stop()
})

test('a notice reads the account through the sweeps and stop closes the stream', async () => {
  const { wiring, broker, pending } = await setup()
  await wiring.jobs!.sweep('close')
  fakeOwnerOrder(broker, soxl)
  fakeFill(broker, '1741315', SOXL_FILL, 300n)
  const before = broker.calls.filter((c) => c === 'todayOrders').length
  fakeNotice(broker, {
    orderNo: '1741315', originalOrderNo: null, orderDate: '2026-12-18', kind: 'new', ticker: 'SOXL', side: 'buy', shares: 3,
    price: 200_000n, filledShares: 3, fillPrice: 199_800n, refused: false, account: { acno: '12345678', asno: '01' },
  })
  await tick(20)
  expect(broker.calls.filter((c) => c === 'todayOrders').length).toBe(before + 1)
  expect(pending.vr).toHaveLength(1)
  await wiring.stop()
  expect(broker.streams[0]!.closed).toBe(true)
})

test('the runtime WebSocket carries what the notice stream uses', async () => {
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response('no', { status: 400 })),
    websocket: { message: (ws, m) => { ws.send(`echo ${String(m)}`) } },
  })
  try {
    const Ctor = runtimeWebSocket()
    const ws = new Ctor(`ws://127.0.0.1:${server.port}/`)
    const seen: string[] = []
    const done = new Promise<void>((resolve) => {
      ws.onopen = () => { seen.push(`open ${ws.readyState}`); ws.send('hi') }
      ws.onmessage = (ev) => { seen.push(String(ev.data)); ws.close() }
      ws.onclose = (ev) => { seen.push(`close ${typeof ev.code}`); resolve() }
      ws.onerror = () => { seen.push('error'); resolve() }
    })
    await done
    expect(seen).toEqual(['open 1', 'echo hi', 'close number'])
  } finally {
    await server.stop(true)
  }
})
