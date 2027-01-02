import { afterEach, beforeEach, expect, test } from 'bun:test'
import { againHead } from '../src/domain/ib/fix-day'
import { storedDaysOf } from '../src/domain/ib/day-plan'
import { mergedOrders } from '../src/domain/orders-out'
import { silence } from './ib-day-fixture'
import { secondSetup } from './ib-second-list-fixture'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

test('two equal orders of one list stay two, and "nothing changed" needs every named list to be the new one', async () => {
  const s = await secondSetup()
  await s.pass('04:31')
  const parts = await s.full()
  const orders = storedDaysOf(parts)[0]!.orders!
  const [one, two] = [orders[0]!, orders[1]!]
  expect(mergedOrders([[one, one], [one, two]])).toEqual([one, one, two])
  expect(mergedOrders([[one], [one, one]])).toEqual([one, one])

  const run = { id: s.runId, ticker: 'TQQQ' }
  const other = parts.map((p) => ({ ...p, ordersJson: '[]' }))
  expect(againHead(run, [parts, parts], orders).same).toBe(true)
  expect(againHead(run, [other, parts], orders).same).toBe(false)
  expect(againHead(run, [parts, other], orders).same).toBe(false)
})
