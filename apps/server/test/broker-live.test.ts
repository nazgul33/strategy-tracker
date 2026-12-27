import { expect, test } from 'bun:test'
import { fakeDropStreams, fakeFill, fakeNotice, fakeOwnerOrder } from '@st/brokers/fake'
import { makeLiveConnections } from '../src/wire/broker/live'
import { deferred, tick } from './deferred'
import { run, soxl, SOXL_FILL, sweepSetup } from './broker-sweep-fixture'

const FOO = { acno: '12345678', asno: '01' }
const notice = (orderNo = '1741315') => ({
  orderNo, originalOrderNo: null, orderDate: '2026-12-18' as const, kind: 'new' as const, ticker: 'SOXL', side: 'buy' as const,
  shares: 3, price: 200_000n, filledShares: 0, fillPrice: null, refused: false, account: FOO,
})

async function liveSetup(runs: Parameters<typeof sweepSetup>[0], opts: Parameters<typeof sweepSetup>[1] = {}) {
  const s = await sweepSetup(runs, { ...opts, webSocket: opts.webSocket ?? true })
  const gate = deferred()
  const sleeps: number[] = []
  const refreshed: number[] = []
  let gated = true
  const live = makeLiveConnections({
    accounts: async () => (await s.runBrokerRepo.liveAccountIds()).map((id) => s.rows.get(id)!),
    sessions: s.brokerSessions,
    refresh: async (id) => { refreshed.push(id) },
    sleep: async (ms) => { sleeps.push(ms); if (gated) await gate.promise },
    log: (l) => s.logs.push(l),
  })
  return { s, live, refreshed, sleeps, open: () => { gated = false; gate.release() } }
}

test('one stream per live account, none for an account with only closed runs', async () => {
  const { s, live } = await liveSetup(
    [run(1, 'SOXL', 'value-rebalancing', {}, 1), run(2, 'SOXL', 'value-rebalancing', { status: 'closed' }, 2)], { accounts: 2 },
  )
  await live.refreshAccounts()
  await live.refreshAccounts()
  expect(s.broker(1).streams).toHaveLength(1)
  expect(s.broker(2).streams).toHaveLength(0)
  expect(live.state(1)).toBe('up')
  expect(live.state(2)).toBe('off')
})

test('ensure opens an account once and a refresh closes the stream of an account that is no longer live', async () => {
  const { s, live } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  await Promise.all([live.ensure(1), live.ensure(1), live.refreshAccounts()])
  expect(s.broker(1).streams).toHaveLength(1)
  s.runBrokerRepo.close(1)
  await live.refreshAccounts()
  expect(s.broker(1).streams[0]!.closed).toBe(true)
  expect(live.state(1)).toBe('off')
  await live.ensure(1)
  expect(s.broker(1).streams).toHaveLength(1)
})

test('notices within the window trigger one refresh', async () => {
  const { s, live, refreshed, sleeps, open } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  await live.refreshAccounts()
  fakeNotice(s.broker(), notice())
  fakeNotice(s.broker(), notice())
  fakeNotice(s.broker(), notice())
  await tick()
  expect(sleeps).toEqual([3000])
  expect(refreshed).toEqual([])
  open()
  await tick()
  expect(refreshed).toEqual([1])
  fakeNotice(s.broker(), notice())
  await tick()
  expect(refreshed).toEqual([1, 1])
  expect(sleeps).toEqual([3000, 3000])
})

test('a reconnect triggers a refresh', async () => {
  const { s, live, refreshed, open } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  open()
  await live.refreshAccounts()
  await tick()
  expect(refreshed).toEqual([])
  const handlers = s.broker().streams[0]!.handlers
  fakeDropStreams(s.broker())
  await tick()
  expect(refreshed).toEqual([])
  handlers.state('up')
  await tick()
  expect(refreshed).toEqual([1])
  handlers.state('up')
  await tick()
  expect(refreshed).toEqual([1])
})

test('the state is up, down after a drop, and off without WebSocket', async () => {
  const { s, live } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  expect(live.state(1)).toBe('off')
  await live.refreshAccounts()
  expect(live.state(1)).toBe('up')
  fakeDropStreams(s.broker())
  expect(live.state(1)).toBe('down')
  s.broker().streams[0]!.handlers.state('up')
  expect(live.state(1)).toBe('up')

  const plain = await liveSetup([run(1, 'SOXL', 'value-rebalancing')], { webSocket: false })
  await plain.live.refreshAccounts()
  expect(plain.live.state(1)).toBe('off')
  expect(plain.s.broker().streams).toHaveLength(0)
})

test('a session that cannot open leaves the state down and is tried again, logging only its kind', async () => {
  const { s, live } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  const real = s.brokerSessions.session
  let failing = true
  s.brokerSessions.session = async (a) => {
    if (failing) throw Object.assign(new Error('secret-detail 1234567801'), { name: 'SecretsUnreadable' })
    return real(a)
  }
  await live.refreshAccounts()
  expect(live.state(1)).toBe('down')
  expect(s.logs).toContain('account 1: live open failed: SecretsUnreadable')
  expect(s.logs.join('\n')).not.toContain('secret-detail')
  failing = false
  await live.ensure(1)
  expect(live.state(1)).toBe('up')
})

test('stop closes every stream and later notices do nothing', async () => {
  const { s, live, refreshed, sleeps, open } = await liveSetup(
    [run(1, 'SOXL', 'value-rebalancing', {}, 1), run(2, 'SOXL', 'value-rebalancing', {}, 2)], { accounts: 2 },
  )
  open()
  await live.refreshAccounts()
  const handlers = [s.broker(1).streams[0]!.handlers, s.broker(2).streams[0]!.handlers]
  await live.stop()
  expect(s.broker(1).streams[0]!.closed).toBe(true)
  expect(s.broker(2).streams[0]!.closed).toBe(true)
  expect(live.state(1)).toBe('off')
  for (const h of handlers) {
    h.notice(notice())
    h.state('down')
    h.state('up')
  }
  await tick()
  await live.refreshAccounts()
  await live.ensure(1)
  expect(refreshed).toEqual([])
  expect(sleeps).toEqual([])
  expect(s.broker(1).streams).toHaveLength(1)
})

test('a notice that is waiting out its window does nothing once the stream is stopped', async () => {
  const { s, live, refreshed, open } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  await live.refreshAccounts()
  fakeNotice(s.broker(), notice())
  await tick()
  await live.stop()
  open()
  await tick()
  expect(refreshed).toEqual([])
})

/** Holds every session open until `release`; an `edited` row gets a session of its own, as after a drop. */
function slowSessions(s: Awaited<ReturnType<typeof liveSetup>>['s']) {
  const gate = deferred()
  const asked: string[] = []
  const real = s.brokerSessions.session
  let own: Awaited<ReturnType<typeof real>> | undefined
  s.brokerSessions.session = async (a) => {
    asked.push(a.secretsEnc)
    const held = await real(a)
    const session = a.secretsEnc === 'edited' ? (own ??= { ...held }) : held
    await gate.promise
    return session
  }
  return { asked, release: () => gate.release() }
}
const streamsOpen = (s: Awaited<ReturnType<typeof liveSetup>>['s']) => s.broker().streams.filter((x) => !x.closed).length

test('reopen is down at once, closes the old stream, and the first up of the new one asks for one read', async () => {
  const { s, live, refreshed, open } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  open()
  await live.refreshAccounts()
  const done = live.reopen(1)
  expect(live.state(1)).toBe('down')
  expect(s.broker().streams[0]!.closed).toBe(true)
  await done
  await tick()
  expect(live.state(1)).toBe('up')
  expect(streamsOpen(s)).toBe(1)
  expect(refreshed).toEqual([1])
})

test('a reopen during an open leaves the old session without a stream and opens the new row once', async () => {
  const { s, live } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  const slow = slowSessions(s)
  const first = live.refreshAccounts()
  await tick()
  s.rows.set(1, { ...s.rows.get(1)!, secretsEnc: 'edited' })
  const second = live.reopen(1)
  const third = live.reopen(1)
  expect(live.state(1)).toBe('down')
  slow.release()
  await Promise.all([first, second, third])
  expect(slow.asked.at(-1)).toBe('edited')
  expect(s.broker().streams).toHaveLength(1)
  expect(streamsOpen(s)).toBe(1)
})

test('rows read before a reopen open nothing: the old row never reaches the sessions', async () => {
  const { s } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  const slow = slowSessions(s)
  slow.release()
  const gate = deferred()
  let held = true
  const live = makeLiveConnections({
    accounts: async () => {
      const rows = [s.rows.get(1)!]
      if (held) await gate.promise
      return rows
    },
    sessions: s.brokerSessions, refresh: async () => {}, sleep: async () => {}, log: (l) => s.logs.push(l),
  })
  const stale = live.refreshAccounts()
  await tick()
  held = false
  s.rows.set(1, { ...s.rows.get(1)!, secretsEnc: 'edited' })
  const done = live.reopen(1)
  gate.release()
  await Promise.all([stale, done])
  expect(slow.asked).toEqual(['edited'])
  expect(streamsOpen(s)).toBe(1)
})

test('a removal during an open leaves no stream and reads off', async () => {
  const { s, live } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  const slow = slowSessions(s)
  const first = live.refreshAccounts()
  await tick()
  s.runBrokerRepo.close(1)
  const second = live.reopen(1)
  slow.release()
  await Promise.all([first, second])
  expect(s.broker().streams).toHaveLength(0)
  expect(live.state(1)).toBe('off')
})

test('reopening an account that no run uses opens no session and leaves no entry', async () => {
  const { s, live } = await liveSetup([run(1, 'SOXL', 'value-rebalancing', { status: 'closed' })])
  await live.reopen(1)
  expect(s.opened).toEqual([])
  expect(live.state(1)).toBe('off')
})

test('a reopen that cannot open stays down, and the next sweep opens it and asks for the read', async () => {
  const { s, live, refreshed, open } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  open()
  await live.refreshAccounts()
  const real = s.brokerSessions.session
  s.brokerSessions.session = async () => { throw new Error('secret-detail') }
  await live.reopen(1)
  expect(live.state(1)).toBe('down')
  expect(streamsOpen(s)).toBe(0)
  expect(refreshed).toEqual([])
  s.brokerSessions.session = real
  await live.refreshAccounts()
  await tick()
  expect(live.state(1)).toBe('up')
  expect(refreshed).toEqual([1])
})

test('a reopen while the server stops leaves no stream, and one after the stop does nothing', async () => {
  const { s, live, open } = await liveSetup([run(1, 'SOXL', 'value-rebalancing')])
  open()
  await live.refreshAccounts()
  const done = live.reopen(1)
  await Promise.all([done, live.stop()])
  expect(streamsOpen(s)).toBe(0)
  expect(live.state(1)).toBe('off')
  await live.reopen(1)
  expect(live.state(1)).toBe('off')
  expect(streamsOpen(s)).toBe(0)
})

test('a notice writes nothing by itself', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')], { webSocket: true })
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  const gate = deferred()
  const live = makeLiveConnections({
    accounts: async () => [s.rows.get(1)!], sessions: s.brokerSessions, refresh: (id) => s.sweeps.refresh(id),
    sleep: () => gate.promise, log: (l) => s.logs.push(l),
  })
  await live.refreshAccounts()
  fakeNotice(s.broker(), { ...notice(), filledShares: 3, fillPrice: 199_800n })
  await tick()
  expect(s.brokerOrderRepo.rows).toHaveLength(0)
  expect(s.pending.vr).toHaveLength(0)
  expect(s.broker().calls.filter((c) => c.startsWith('todayOrders'))).toHaveLength(0)
  gate.release()
  await tick(20)
  expect(s.broker().calls.filter((c) => c === 'todayOrders')).toHaveLength(1)
  expect(s.pending.vr).toHaveLength(1)
  await live.stop()
})
