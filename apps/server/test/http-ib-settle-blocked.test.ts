import { describe, expect, test } from 'bun:test'
import { assumedHttp, TUE_AM_ISO } from './ib-assumed-http-fixture'
import { A_DAY, DAY_ORDERS } from './ib-assumed-fixture'
import { press } from './ib-press-http-fixture'

const ORDER_DAY = '2026-12-08'
const OWNER_ON = '2026-12-02'
const PROVIDER_ON = '2026-12-03'

/**
 * 100 shares since 12-01, orders sent for 12-07 (its close fills the main buy), a stored reference price for 12-08 and the row of a morning
 * that skipped 12-08, so that a write sends its first orders when the plan of 12-08 is not blocked. `pair`: the owner's split of 12-02 and the provider's of 12-03 are recorded too, which blocks that plan (`split-merge`).
 */
async function blockedByPair(pair = true) {
  const s = await assumedHttp(TUE_AM_ISO)
  await s.hold(100)
  await s.close(A_DAY, 310_000n, 320_000n)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: ORDER_DAY, kind: 'skipped', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: ORDER_DAY, price: 310_000n, source: 'premarket' })
  if (pair) {
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: PROVIDER_ON, numerator: 2, denominator: 1 }, [])
    expect((await s.detail()).plan).toMatchObject({ blocked: 'split-merge', orders: [] })
  }
  return s
}

describe('control: the same run with no pair of splits', () => {
  test('a press sends the orders of the order day (orders: sent)', async () => {
    const s = press(await blockedByPair(false))
    const pid = await s.pending({ filledOn: A_DAY, shares: 12, price: 310_000n })
    const res = await s.bookRow(pid)
    expect(res).toMatchObject({ status: 200, body: { days: [{ status: 'done', booked: 1 }], orders: 'sent' } })
    expect(s.f.sent).toHaveLength(1)
  })
})

describe('a settle and a press on a run whose plan is blocked by a pair of splits', () => {
  test('"Filled as assumed" answers orders: null and notifies nobody', async () => {
    const s = await blockedByPair()
    const logs = s.f.ib.logs.length
    const res = await s.settle(A_DAY)
    expect(res).toMatchObject({ status: 200, body: { days: [{ date: A_DAY }], orders: null } })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toHaveLength(logs)
  })

  test('a press answers orders: null and notifies nobody', async () => {
    const s = press(await blockedByPair())
    const pid = await s.pending({ filledOn: A_DAY, shares: 12, price: 310_000n })
    const logs = s.f.ib.logs.length
    const res = await s.bookRow(pid)
    expect(res).toMatchObject({ status: 200, body: { days: [{ status: 'done', booked: 1 }], orders: null } })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toHaveLength(logs)
  })
})
