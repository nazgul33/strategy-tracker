import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, A_TICKER } from './ib-assumed-fixture'
import { assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'
import { fixSent } from './ib-plan-fixture'

/** Tuesday 2026-12-08, 10:00 New York. */
const TUE_AM = '2026-12-08T15:00:00Z'
const pending = (ticker: string) => ({ ticker, effectiveOn: A_NEXT, numerator: 2, denominator: 1, quiet: false })

/** The assumed-fills run holding 100 shares, with Monday's close and Tuesday's reference price stored. */
async function holding() {
  const s = await assumedHttp(TUE_AM)
  await s.hold(100)
  await s.close(A_DAY, 310_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 310_000n, source: 'premarket' })
  return s
}
const resend = (s: AssumedHttp) => s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})

describe('the run detail while a split of the ticker is pending', () => {
  it('is blocked split-pending with no orders and no last close, nothing to resend; once the row is gone the plan is unblocked, and a fixed day is resent', async () => {
    const s = await holding()
    await s.f.repos.priceSplitPendingRepo.put([pending(A_TICKER)])

    const detail = await s.detail()
    expect(detail.plan).toMatchObject({ blocked: 'split-pending', orders: [], lastClose: null, date: A_NEXT })
    expect(await resend(s)).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toEqual([])

    await s.f.repos.priceSplitPendingRepo.remove(A_TICKER, [A_NEXT])
    const after = await s.detail()
    expect(after.plan.blocked).toBeNull()
    expect(after.plan.orders.length).toBeGreaterThan(0)
    await fixSent(s.f.repos, s.runId, A_NEXT, '10:00')
    expect(await resend(s)).toMatchObject({ status: 200, body: { sent: true } })
  })

  it('a pending split of another ticker does not block', async () => {
    const s = await holding()
    await s.f.repos.priceSplitPendingRepo.put([pending('OTHR')])
    expect((await s.detail()).plan.blocked).toBeNull()
  })

  it('a paused run is paused, not split-pending', async () => {
    const s = await holding()
    await s.f.repos.priceSplitPendingRepo.put([pending(A_TICKER)])
    expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'paused' })).status).toBe(200)
    expect((await s.detail()).plan.blocked).toBe('paused')
  })
})
