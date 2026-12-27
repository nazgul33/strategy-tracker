import { expect, test } from 'bun:test'
import { makeRegistry, mpopPlatform, type Platform, type WebSocketCtor } from '@st/brokers'
import { fakeDropStreams, fakeFill, fakeNotice, fakeOwnerOrder, fakePlatform, makeFakeBroker } from '@st/brokers/fake'
import { makeBrokerWiring, runtimeWebSocket, type BrokerWiringRepos } from '../src/wire/broker/wiring'
import { addBody } from './broker-accounts-harness'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos, fakeRunBrokerRepo } from './broker-domain-fakes'
import { makeBrokerReadFake, makeBrokerRepoFake, makeSymbolRepoFake } from './broker-fakes'
import { run, soxl, SOXL_FILL, SWEEP, SYMBOLS } from './broker-sweep-fixture'
import { deferred, tick } from './deferred'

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

interface ManualStream { up(): void; closed: boolean }

/** The fake platform with streams that report `up` only when told, each closed by its own session alone, as Meritz's are. */
const manualPlatform = (broker: ReturnType<typeof makeFakeBroker>, streams: ManualStream[]): Platform => {
  const inner = fakePlatform(broker)
  return {
    info: inner.info,
    open: (account, deps) => {
      const session = inner.open!(account, deps)
      const own: ManualStream[] = []
      return {
        ...session,
        notices: (h) => {
          const stream: ManualStream = { up: () => h.state('up'), closed: false }
          own.push(stream)
          streams.push(stream)
          return { close: async () => { stream.closed = true } }
        },
        close: async () => { for (const s of own) s.closed = true },
      }
    },
  }
}

async function setup(opts: { webSocket?: boolean; silent?: boolean; manual?: ManualStream[] } = {}) {
  const runBrokerRepo = fakeRunBrokerRepo([run(1, 'SOXL', 'value-rebalancing')])
  const pending = fakePendingRepos()
  const repos: BrokerWiringRepos = {
    brokerAccountRepo: makeBrokerRepoFake(), brokerSymbolRepo: makeSymbolRepoFake(), brokerReadRepo: makeBrokerReadFake(), runBrokerRepo,
    brokerOrderRepo: fakeBrokerOrderRepo(), brokerFillRepo: fakeBrokerFillRepo(), ...pending,
    notificationRepo: { insert: async () => {} },
    runRepo: { get: async () => null }, vrRunRepo: { get: async (id: number) => (id === 1 ? { id } : null) }, ibRunRepo: { get: async () => null },
  }
  const broker = makeFakeBroker({ symbols: SYMBOLS })
  const logs: string[] = []
  const wiring = makeBrokerWiring({
    repos, env: { brokerSecretKey: KEY, telegram: null }, send: async () => {}, lang: () => 'en',
    registry: makeRegistry([opts.manual ? manualPlatform(broker, opts.manual) : opts.silent ? silentPlatform(broker) : fakePlatform(broker), mpopPlatform]),
    fetch: (async () => { throw new Error('no network in tests') }) as unknown as typeof fetch, now: () => SWEEP, sleep: async () => {},
    log: (l) => logs.push(l),
    ...(opts.webSocket === false ? {} : { WebSocket: class {} as unknown as WebSocketCtor }),
  })
  const added = await wiring.accounts.add(addBody())
  expect(added.id).toBe(1)
  return { wiring, broker, repos, runBrokerRepo, pending, logs }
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

test('the runtime WebSocket is the global one, which the notice stream uses (its handshake is checked in scripts/e2e-broker.ts)', () => {
  expect(runtimeWebSocket() as unknown).toBe(globalThis.WebSocket)
})

test('the panel lists a final order of the injected clock\'s day, not of the wall clock', async () => {
  const { wiring, broker } = await setup({ webSocket: false })
  fakeOwnerOrder(broker, soxl)
  fakeFill(broker, '1741315', SOXL_FILL, 300n)
  await wiring.jobs!.sweep('close')
  const orders = (await wiring.panel.panel(1))!.broker!.orders
  expect(orders.map((o) => [o.tradeDate, o.status])).toEqual([['2026-12-18', 'filled']])
})

/** A wiring whose account has one stream that is up. */
async function connected() {
  const streams: ManualStream[] = []
  const w = await setup({ manual: streams })
  expect(await liveOf(w.wiring)).toBe('down')
  streams[0]!.up()
  expect(await liveOf(w.wiring)).toBe('up')
  const reads = () => w.broker.calls.filter((c) => c === 'todayOrders').length
  return { ...w, streams, reads }
}

const open = (streams: ManualStream[]) => streams.filter((s) => !s.closed)

test('an edit closes the stream and opens one on the new session: down until it is up, and then one read', async () => {
  const { wiring, broker, streams, reads } = await connected()
  await wiring.accounts.edit(1, { credentials: { appKey: 'NEWKEY-abcdef12' } })
  expect(await liveOf(wiring)).toBe('down')
  expect(streams.map((s) => s.closed)).toEqual([true, false])
  expect(broker.opened.at(-1)!.credentials.appKey).toBe('NEWKEY-abcdef12')
  expect(reads()).toBe(0)
  streams[1]!.up()
  expect(await liveOf(wiring)).toBe('up')
  await tick(20)
  expect(reads()).toBe(1)
  await wiring.stop()
})

test('an edit answers without waiting for the live connection, and two in a row leave one open stream', async () => {
  const { wiring, broker, runBrokerRepo, streams } = await connected()
  const gate = deferred()
  const real = runBrokerRepo.liveAccountIds
  runBrokerRepo.liveAccountIds = async () => { await gate.promise; return real() }
  await wiring.accounts.edit(1, { credentials: { appKey: 'NEWKEY-abcdef12' } })
  await wiring.accounts.edit(1, { credentials: { appKey: 'NEWKEY-second34' } })
  expect(open(streams)).toEqual([])
  gate.release()
  expect(await liveOf(wiring)).toBe('down')
  expect(open(streams)).toHaveLength(1)
  expect(broker.opened.at(-1)!.credentials.appKey).toBe('NEWKEY-second34')
  await wiring.stop()
  expect(open(streams)).toEqual([])
})

test('a removed account keeps no stream and reads off', async () => {
  const { wiring, runBrokerRepo, streams } = await connected()
  runBrokerRepo.close(1)
  await wiring.accounts.remove(1)
  expect(open(streams)).toEqual([])
  expect(await liveOf(wiring)).toBe('off')
  expect(streams).toHaveLength(1)
  await wiring.stop()
})
