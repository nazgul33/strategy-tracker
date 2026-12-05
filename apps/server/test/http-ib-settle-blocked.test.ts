import { describe, expect, test } from 'bun:test'
import { assumedHttp, TUE_AM_ISO } from './ib-assumed-http-fixture'
import { A_DAY, DAY_ORDERS } from './ib-assumed-fixture'

const ORDER_DAY = '2026-12-08'
const OWNER_ON = '2026-12-02'
const PROVIDER_ON = '2026-12-03'

/**
 * 100 shares since 12-01, orders sent for 12-07 (its close fills the main buy) and a stored reference price for 12-08, so that the plan of
 * 12-08 is final. `pair`: the owner's split of 12-02 and the provider's of 12-03 are recorded too, which blocks that plan (`split-merge`).
 */
async function blockedByPair(pair = true) {
  const s = await assumedHttp(TUE_AM_ISO)
  await s.hold(100)
  await s.close(A_DAY, 310_000n, 320_000n)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: ORDER_DAY, price: 310_000n, source: 'premarket' })
  if (pair) {
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: PROVIDER_ON, numerator: 2, denominator: 1 }, [], null)
    expect((await s.detail()).plan).toMatchObject({ blocked: 'split-merge', orders: [] })
  }
  return s
}

describe('control: the same run with no pair of splits', () => {
  test('a settle sends the orders of the order day (resent: true)', async () => {
    const s = await blockedByPair(false)
    expect((await s.detail()).plan.blocked).toBeNull()
    expect(await s.settle(A_DAY)).toMatchObject({ status: 200, body: { resent: true } })
    expect(s.f.sent).toHaveLength(1)
  })

  test('a confirm sends the orders of the order day (resent: true)', async () => {
    const s = await blockedByPair(false)
    const pid = await s.pending({ filledOn: A_DAY, shares: 12, price: 310_000n })
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/pending/${pid}/confirm`, { seen: await s.seenOf(pid) })
    expect(res).toMatchObject({ status: 201, body: { resent: true } })
    expect(s.f.sent).toHaveLength(1)
  })
})

describe('a settle and a confirm on a run whose plan is blocked by a pair of splits', () => {
  test('"Filled as assumed" answers resent: false and notifies nobody', async () => {
    const s = await blockedByPair()
    const logs = s.f.ib.logs.length
    const res = await s.settle(A_DAY)
    expect(res).toMatchObject({ status: 200, body: { days: [{ date: A_DAY }], resent: false } })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toHaveLength(logs)
  })

  test('a confirm answers resent: false and notifies nobody', async () => {
    const s = await blockedByPair()
    const pid = await s.pending({ filledOn: A_DAY, shares: 12, price: 310_000n })
    const logs = s.f.ib.logs.length
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/pending/${pid}/confirm`, { seen: await s.seenOf(pid) })
    expect(res).toMatchObject({ status: 201, body: { resent: false } })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toHaveLength(logs)
  })
})
