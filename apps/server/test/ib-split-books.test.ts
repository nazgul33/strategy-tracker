import { describe, expect, test } from 'bun:test'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { priceAtLastClose } from './ib-day-fixture'

const TUE_AM = '2026-12-08T15:00:00Z'
const SPLIT_DAY = '2026-12-03'
const SELL_DAY = '2026-12-04'

/** 10 shares bought on 12-02, a provider's 1-for-10 split on 12-03 (assumed: 1 share) and a booked sell of 8 on 12-04. */
async function broken() {
  const s = await ibSetup(TUE_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
  const sell = await seedIbFill(s, id, 'sell', 8, 1_000_000n, SELL_DAY)
  await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10 }, [])
  priceAtLastClose(s.f)
  return { s, id, sell }
}

describe('an assumed split that breaks the books', () => {
  test('the plan is blocked split-books and names the split and the fault', async () => {
    const { s, id } = await broken()
    const { plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(plan).toMatchObject({ blocked: 'split-books', orders: [], splitBlock: { kind: 'books', effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 10, fault: 'negative-shares' } })
  })

  test('a typed buy is refused ib-split-answer-first', async () => {
    const { s, id } = await broken()
    const res = await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '100', fee: '0', filledOn: '2026-12-07' })
    expect(res).toEqual({ status: 422, body: { error: 'ib-split-answer-first' } })
    expect(s.f.ib.fills).toHaveLength(2)
  })

  test('fix shares and price dated the split day is accepted, and the plan is no longer blocked by the books', async () => {
    const { s, id } = await broken()
    const res = await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'manual', effectiveOn: SPLIT_DAY, shares: 10, avgPrice: '100' })
    expect(res.status).toBe(201)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.plan.blocked).toBeNull()
  })

  test('the delete of the sell is accepted', async () => {
    const { s, id, sell } = await broken()
    expect((await s.req('DELETE', `/api/ib/runs/${id}/fills/${sell}`)).status).toBe(204)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.plan.blocked).toBeNull()
  })

  test('a write that fails the books on its own, with no assumed split at fault, keeps its own code', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
    const res = await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'sell', shares: 11, price: '100', fee: '0', filledOn: '2026-12-07' })
    expect(res.body.error).toBe('ib-negative-shares')
  })
})
