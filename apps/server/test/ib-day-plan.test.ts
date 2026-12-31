import { expect, test } from 'bun:test'
import { splitOrders, unionOrders } from '../src/domain/ib/day-plan'
import { DAY_ORDERS, order } from './ib-assumed-fixture'

test('the limit take-profit is the limit part, everything else the close part', () => {
  const { limit, close } = splitOrders(DAY_ORDERS)
  expect(limit.map((o) => o.kind)).toEqual(['take-profit'])
  expect(close.map((o) => o.kind)).toEqual(['main', 'average', 'quarter'])
  expect(unionOrders(limit, close)).toEqual(DAY_ORDERS)
})

test('a take-profit of type loc and a reverse day belong to the close part', () => {
  const loc = [order('sell', 'loc', 'quarter', 331_000n, 25), order('sell', 'loc', 'take-profit', 362_000n, 75)]
  expect(splitOrders(loc)).toEqual({ limit: [], close: loc })
  const reverse = [order('sell', 'moc', 'reverse-sell', null, 10)]
  expect(splitOrders(reverse)).toEqual({ limit: [], close: reverse })
})
