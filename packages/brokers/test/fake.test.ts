import { expect, test } from 'bun:test'
import { fakePlatform, makeFakeBroker } from '../src/fake/fake'
import { MERITZ_INFO } from '../src/meritz/info'
import type { Holding, OrderState, PlatformDeps, StoredToken } from '../src/types'

const ACCOUNT = { accountNumber: '1234', credentials: {} }

function deps(): { deps: PlatformDeps; puts: StoredToken[] } {
  const puts: StoredToken[] = []
  let stored: StoredToken | null = null
  return {
    puts,
    deps: {
      fetch: (() => { throw new Error('no network') }) as unknown as typeof fetch,
      now: () => 1_000,
      sleep: async () => {},
      log: () => {},
      tokenStore: {
        get: async () => stored,
        put: async (t) => { puts.push(t); stored = t },
        clear: async () => { stored = null },
      },
    },
  }
}

const holding = (ticker: string, kind: Holding['kind'], shares: number, fraction: boolean): Holding =>
  ({ ticker, orderExchange: 'NASD', kind, shares, sellable: shares, fraction })

test("fakePlatform reuses Meritz's info", () => {
  expect(fakePlatform(makeFakeBroker()).info).toBe(MERITZ_INFO)
})

test('check reports seeded cash, holdings and prices', async () => {
  const broker = makeFakeBroker({
    usdOrderable: 123_456_700n,
    holdings: [holding('AAA', 'normal', 10, false), holding('BBB', 'fractional', 0, true)],
    prices: 'delayed',
  })
  const s = fakePlatform(broker).open!(ACCOUNT, deps().deps)
  expect(await s.check()).toEqual({ ok: true, accountNumber: 'unchecked', usdOrderable: 123_456_700n, holdings: 2, prices: 'delayed' })
  expect(broker.opened).toEqual([ACCOUNT])
})

test('fail login', async () => {
  const s = fakePlatform(makeFakeBroker({ fail: 'login' })).open!(ACCOUNT, deps().deps)
  expect(await s.check()).toEqual({ ok: false, reason: 'login', code: 'fake', detail: 'fake login' })
  await expect(s.holdings()).rejects.toMatchObject({ kind: 'login' })
})

test('the token store gets a token on the first call', async () => {
  const d = deps()
  const s = fakePlatform(makeFakeBroker()).open!(ACCOUNT, d.deps)
  await s.check()
  await s.cash()
  expect(d.puts).toEqual([{ token: 'fake-token', expiresAt: 1_000 + 604_800_000 }])
})

test('calls are recorded in order', async () => {
  const broker = makeFakeBroker({
    reservations: [
      { ref: { reservationNo: '1', date: '2026-12-14' }, ticker: 'A', orderExchange: 'NASD', side: 'buy', type: 'limit', kind: 'normal', submitAt: 'open', firstDay: '2026-12-14', lastDay: '2026-12-15', shares: 1, filledShares: 0, price: null, cancelled: false, cancellable: true, fraction: false },
      { ref: { reservationNo: '2', date: '2026-12-14' }, ticker: 'A', orderExchange: 'NASD', side: 'buy', type: 'limit', kind: 'normal', submitAt: 'open', firstDay: '2027-02-01', lastDay: '2027-02-02', shares: 1, filledShares: 0, price: null, cancelled: false, cancellable: true, fraction: false },
    ],
    symbols: { AAPL: { ticker: 'AAPL', orderExchange: 'NASD', priceExchange: 'NAS' } },
  })
  const s = fakePlatform(broker).open!(ACCOUNT, deps().deps)
  await s.check()
  expect((await s.resolve('AAPL'))?.priceExchange).toBe('NAS')
  expect(await s.resolve('ZZZ')).toBeNull()
  const r = await s.reservations('2026-12-14', '2027-01-20')
  expect(r.map((x) => x.ref.reservationNo)).toEqual(['1'])
  expect(broker.calls).toEqual(['check', 'resolve:AAPL', 'resolve:ZZZ', 'reservations:2026-12-14:2027-01-20'])
})

test('ordersBetween gives the seeded history by order date, and close is recorded', async () => {
  const row = (orderNo: string, orderDate: OrderState['ref']['orderDate']): OrderState => ({
    ref: { orderNo, orderDate }, originalOrderNo: null, ticker: 'AAPL', orderExchange: '0537', side: 'buy', type: 'limit', kind: 'new',
    shares: 1, filledShares: 0, cancelledShares: 0, price: null, avgFillPrice: null, filledAmount: 0n, fee: null, feeParts: null,
    status: 'open', refusal: null, placedAt: '', placedAtMs: null, fraction: false,
  })
  const broker = makeFakeBroker({ history: [row('1', '2026-12-16'), row('2', '2026-12-17'), row('3', '2026-12-19'), row('4', '2026-12-20')] })
  const s = fakePlatform(broker).open!(ACCOUNT, deps().deps)
  expect((await s.ordersBetween('2026-12-17', '2026-12-19')).map((o) => o.ref.orderNo)).toEqual(['2', '3'])
  await s.close()
  await s.close()
  expect(broker.calls).toEqual(['ordersBetween:2026-12-17:2026-12-19', 'close', 'close'])
})
