import { describe, expect, test } from 'bun:test'
import type { OrderState } from '../packages/brokers/src/index'
import { fakePlatform, makeFakeBroker } from '../packages/brokers/src/fake/fake'
import { feeLine, parseCheckArgs, reportJson, runBrokerCheck } from './broker-check'

const order = (orderNo: string, filledShares: number): OrderState => ({
  ref: { orderNo, orderDate: '2026-12-21' }, originalOrderNo: null, ticker: 'AAPL', orderExchange: '0537', side: 'buy',
  type: 'limit', kind: 'new', shares: 2, filledShares, cancelledShares: 0, price: 1_000_000n, avgFillPrice: null,
  filledAmount: 0n, fee: null, feeParts: null, status: filledShares > 0 ? 'filled' : 'open', refusal: null,
  placedAt: '2026-12-21 09:30:00', placedAtMs: Date.parse('2026-12-21T00:30:00Z'), fraction: false,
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
  test('prints both fee parts and their total', async () => {
    const priced: OrderState = { ...order('1234', 2), fee: 552n, feeParts: { commission: 512n, local: 40n } }
    const { session } = open({ orders: [priced, order('1235', 0)] })
    const lines: string[] = []
    const report = await runBrokerCheck(session, { ticker: 'AAPL', today: '2026-12-21', log: (l) => lines.push(l) })
    expect(lines).toContain('order 1234 fee commission 0.0512 local 0.004 total 0.0552')
    expect(lines.filter((l) => l.includes(' fee '))).toHaveLength(1)
    const json = JSON.parse(reportJson(report)).todayOrders[0]
    expect(json.fee).toBe('552')
    expect(json.feeParts).toEqual({ commission: '512', local: '40' })
    expect(feeLine({ ...priced, feeParts: { commission: 512n, local: null } })).toBe('order 1234 fee commission 0.0512 local none total 0.0552')
    expect(feeLine(order('1', 0))).toBeNull()
  })
  test('prints raw and parsed times', async () => {
    const vr: OrderState = { ...order('1741315', 3), ticker: 'SOXL', placedAt: '2026-12-18 23:40:05', placedAtMs: Date.UTC(2026, 11, 18, 14, 40, 5) }
    const unparsed: OrderState = { ...order('1741316', 0), placedAt: 'garbled', placedAtMs: null }
    const { session, broker } = open({
      orders: [vr, unparsed],
      executions: { '1741315': [{ execNo: '1', orderNo: '1741315', shares: 3, price: 199_800n, amount: 599_400n, filledAt: '2026-12-19 06:00:00', filledAtMs: Date.UTC(2026, 11, 18, 21, 0, 0), fraction: false }] },
    })
    const lines: string[] = []
    await runBrokerCheck(session, { ticker: 'SOXL', today: '2026-12-18', log: (l) => lines.push(l) })
    expect(broker.calls).toContain('executions:1741315')
    const placed = lines.find((l) => l.startsWith('order 1741315 placed'))!
    for (const part of ['2026-12-18 23:40:05', '2026-12-18T14:40:05Z', '09:40:05 NY', '23:40:05 KST']) expect(placed).toContain(part)
    const exec = lines.find((l) => l.startsWith('order 1741315 execution 1'))!
    for (const part of ['2026-12-19 06:00:00', '2026-12-18T21:00:00Z', '16:00:00 NY', '06:00:00 KST']) expect(exec).toContain(part)
    expect(lines.find((l) => l.startsWith('order 1741316 placed'))).toBe('order 1741316 placed garbled (not a time)')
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
