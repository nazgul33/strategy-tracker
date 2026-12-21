import { describe, expect, test } from 'bun:test'
import type { OrderState } from '../packages/brokers/src/index'
import { fakePlatform, makeFakeBroker } from '../packages/brokers/src/fake/fake'
import { parseCheckArgs, reportJson, runBrokerCheck } from './broker-check'

const order = (orderNo: string, filledShares: number): OrderState => ({
  ref: { orderNo, orderDate: '2026-12-21' }, originalOrderNo: null, ticker: 'AAPL', orderExchange: '0537', side: 'buy',
  type: 'limit', kind: 'new', shares: 2, filledShares, cancelledShares: 0, price: 1_000_000n, avgFillPrice: null,
  filledAmount: 0n, fee: 0n, status: filledShares > 0 ? 'filled' : 'open', refusal: null, placedAt: '20261221093000', fraction: false,
})

function open(seed: Parameters<typeof makeFakeBroker>[0]) {
  const broker = makeFakeBroker(seed)
  let stored: { token: string; expiresAt: number } | null = null
  const session = fakePlatform(broker).open!({ appKey: 'k', appSecret: 's', accountNumber: '1', macAddress: 'm' } as never, {
    fetch, now: () => 0, sleep: async () => {}, log: () => {},
    tokenStore: { get: async () => stored, put: async (t: { token: string; expiresAt: number }) => { stored = t }, clear: async () => { stored = null } },
  } as never)
  return { broker, session }
}

describe('parseCheckArgs', () => {
  test('nickname with the default ticker', () => {
    expect(parseCheckArgs(['Main US'])).toEqual({ nickname: 'Main US', ticker: 'AAPL' })
  })
  test('ticker is upper-cased', () => {
    expect(parseCheckArgs(['Main US', '--ticker', 'tqqq'])).toEqual({ nickname: 'Main US', ticker: 'TQQQ' })
  })
  test('errors', () => {
    expect('error' in parseCheckArgs([])).toBe(true)
    expect('error' in parseCheckArgs(['a', '--ticker'])).toBe(true)
  })
})

describe('runBrokerCheck', () => {
  test('runs the reads in order', async () => {
    const { broker, session } = open({ orders: [order('1234', 2), order('1235', 0)] })
    await runBrokerCheck(session, { ticker: 'AAPL', today: '2026-12-21', log: () => {} })
    expect(broker.calls).toEqual(['check', 'holdings', 'todayOrders', 'reservations:2026-12-14:2027-01-20', 'resolve:AAPL', 'executions:1234'])
  })
  test('a failed check stops after check', async () => {
    const { broker, session } = open({ fail: 'login' })
    const report = await runBrokerCheck(session, { ticker: 'AAPL', today: '2026-12-21', log: () => {} })
    expect(broker.calls).toEqual(['check'])
    expect(Object.keys(report)).toEqual(['check'])
  })
  test('reportJson writes bigints as strings', async () => {
    const { session } = open({ usdOrderable: 123456700n })
    const report = await runBrokerCheck(session, { ticker: 'AAPL', today: '2026-12-21', log: () => {} })
    expect(JSON.parse(reportJson(report)).check.usdOrderable).toBe('123456700')
  })
})

test('the script reads no environment at import', async () => {
  const saved = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
  try {
    await import('./broker-check')
  } finally {
    if (saved !== undefined) process.env.DATABASE_URL = saved
  }
})
