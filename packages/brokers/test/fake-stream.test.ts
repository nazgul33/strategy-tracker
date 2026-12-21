import { expect, test } from 'bun:test'
import { fakeDropStreams, fakeNotice, fakePlatform, makeFakeBroker } from '../src/fake/fake'
import type { NoticeHandlers, OrderNotice, PlatformDeps } from '../src/types'

function deps(withSocket = true): PlatformDeps {
  return {
    fetch: (() => { throw new Error('no network') }) as unknown as typeof fetch,
    now: () => 1_000, sleep: async () => {}, log: () => {},
    tokenStore: { get: async () => null, put: async () => {}, clear: async () => {} },
    ...(withSocket ? { WebSocket: class {} as unknown as NonNullable<PlatformDeps['WebSocket']> } : {}),
  }
}

const account = { accountNumber: '1234567801', credentials: {} }
const notice: OrderNotice = {
  orderNo: '1', originalOrderNo: null, orderDate: '2026-12-18', kind: 'new', ticker: 'SOXL', side: 'buy',
  shares: 3, price: 200_000n, filledShares: 0, fillPrice: null, refused: false, account: { acno: '12345678', asno: '01' },
}

function recorder() {
  const log: string[] = []
  const h: NoticeHandlers = {
    notice: (n) => log.push('notice:' + n.orderNo), state: (s) => log.push('state:' + s), trouble: () => log.push('trouble'),
  }
  return { log, h }
}

test('a notice reaches every open stream', () => {
  const broker = makeFakeBroker()
  const s = fakePlatform(broker).open!(account, deps())
  const a = recorder()
  const b = recorder()
  s.notices!(a.h)
  const second = s.notices!(b.h)
  fakeNotice(broker, notice)
  void second.close()
  fakeNotice(broker, { ...notice, orderNo: '2' })
  expect(a.log).toEqual(['state:up', 'notice:1', 'notice:2'])
  expect(b.log).toEqual(['state:up', 'notice:1'])
})

test('a dropped stream reports down and a new notices() call reports up', () => {
  const broker = makeFakeBroker()
  const s = fakePlatform(broker).open!(account, deps())
  const r = recorder()
  s.notices!(r.h)
  fakeDropStreams(broker)
  fakeNotice(broker, notice)
  expect(r.log).toEqual(['state:up', 'state:down'])
  const again = recorder()
  s.notices!(again.h)
  fakeNotice(broker, notice)
  expect(again.log).toEqual(['state:up', 'notice:1'])
  expect(broker.streams.map((x) => x.closed)).toEqual([true, false])
})

test('close() closes the stream and records close', async () => {
  const broker = makeFakeBroker()
  const s = fakePlatform(broker).open!(account, deps())
  const stream = s.notices!(recorder().h)
  await stream.close()
  expect(broker.streams[0]!.closed).toBe(true)
  expect(broker.calls).toEqual(['notices', 'close'])
})

test('no WebSocket in deps means no notices method', () => {
  const s = fakePlatform(makeFakeBroker()).open!(account, deps(false))
  expect(s.notices).toBeUndefined()
})
