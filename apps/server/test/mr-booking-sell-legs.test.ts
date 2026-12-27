import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import { D, sellSetup, sellAt, sellTyped, orderOf, lastFill } from './mr-sell-fixture'
import { ev } from './mr-sell-attribute-fixture'

const TARGET = ev('target')

describe('sell matching with target and stop legs', () => {
  test('a target fill books to a target, not to a loose stop on another bucket', async () => {
    // bucket 0: buy 100.00, stop trigger 97.00; bucket 9: buy 90.00, target limit 91.00. 91.50 is also <= 97.00.
    const { f, deps, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 9, shares: 10, buy: '90.00' }],
      [
        { idx: 0, kind: 'sell_loc', price: '103.00' }, { idx: 0, kind: 'stop_sell', price: '97.00' },
        { idx: 9, kind: 'sell_loc', price: '91.00' }, { idx: 9, kind: 'stop_sell', price: '87.00' },
      ],
    )
    await sellTyped(runId, 10, '91.50', deps, TARGET)
    expect(lastFill(f).bucketIdx).toBe(9)
    expect(orderOf(f, 9, 'sell_loc').status).toBe('filled')
    expect(orderOf(f, 0, 'stop_sell').status).toBe('open')
    expect(orderOf(f, 0, 'sell_loc').status).toBe('open')
  })

  test('a buy order is never evidence for a sell, so the bucket with a fitting stop takes it', async () => {
    // Bucket 0 holds enough and its buy_loc limit (90.00) is under the fill, so a buy order read as a target would fit and make this ambiguous.
    const { f, deps, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 3, shares: 10, buy: '96.00' }],
      [{ idx: 3, kind: 'stop_sell', price: '93.00' }],
    )
    await f.repos.orderRepo.insertMany([{ runId, tradeDate: D, kind: 'buy_loc', bucketIdx: 0, limitPrice: parseUsd('90.00'), shares: 10, status: 'open' }])
    await sellAt(runId, 10, '92.50', deps)
    expect(lastFill(f).bucketIdx).toBe(3)
    expect(orderOf(f, 3, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 0, 'buy_loc').status).toBe('open')
  })

  test('market_sell still matches at any price', async () => {
    const { f, deps, runId } = await sellSetup(
      [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 2, shares: 10, buy: '100.00' }],
      [{ idx: 2, kind: 'market_sell', price: '0' }],
    )
    await sellAt(runId, 10, '50.00', deps)
    expect(lastFill(f).bucketIdx).toBe(2)
    expect(orderOf(f, 2, 'market_sell').status).toBe('filled')
  })
})
