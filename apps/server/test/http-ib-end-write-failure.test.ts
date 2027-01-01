import { describe, expect, it } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { A_DAY, A_NEXT, order } from './ib-assumed-fixture'
import { assumedHttp, FRI, fillBody } from './ib-assumed-http-fixture'
import { noBuy, post as correct, detail } from './ib-corrections-fixture'
import { failOpenOnce, logged } from './ib-end-write-fixture'
import { seedClose, seedIbFill } from './ib-http-fixture'
import { DAY, enter, fill, hold, position, THREE_FOR_TWO, THU_AM } from './ib-owner-split-fixture'
import { merge, paired, sell } from './ib-split-merge-fixture'

const THU = '2026-12-03'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)
const SELL_2 = order('sell', 'moc', 'quarter', null, 2)

/** 10 shares bought on 12-01; Thursday's close fills a buy of 2 and Friday's a sell of 2; Monday's orders fill nothing. A sell-out of 12-08 ends the cycle on 12-09. */
async function threeDays() {
  const s = await assumedHttp()
  await s.hold(10)
  await s.sent(THU, [BUY_2])
  await s.close(THU, 310_000n)
  await s.sent(FRI, [SELL_2])
  await s.close(FRI, 310_000n)
  await s.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
  await s.close(A_DAY, 310_000n)
  return s
}

describe('a write that is stored never answers 500 because the next cycle could not open', () => {
  it('a typed sell-out accepted with its token: 201, the fill stored, the failure logged; the read after the write opens cycle 2', async () => {
    const s = await threeDays()
    const sellOut = fillBody('sell', 10, '34', A_NEXT, 'quarter')
    const asked = await s.addFill(sellOut)
    expect(asked.status).toBe(409)
    const failing = failOpenOnce(s)
    const { res, lines } = await logged(() => s.addFill({ ...sellOut, acceptCycleEnd: asked.body.token }), s.runId)
    expect(res.status).toBe(201)
    expect(res.body.id).toBeGreaterThan(0)
    expect([failing.thrown(), lines]).toEqual([1, 1])
    // `afterWrite` read the run after the failed open and opened the cycle then.
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(s.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true, runId: s.runId })])
    expect(s.f.ib.fills.find((f) => f.id === res.body.id)).toMatchObject({ side: 'sell', shares: 10, filledOn: A_NEXT })

    expect((await s.req('GET', `/api/ib/runs/${s.runId}/cycles`)).status).toBe(200)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  it('an edit that ends the cycle: 200 or 204 with the fill changed, and logged', async () => {
    const s = await threeDays()
    const typed = await s.addFill(fillBody('sell', 4, '34', A_NEXT, 'quarter'))
    expect(typed.status).toBe(201)
    const long = fillBody('sell', 10, '34', A_NEXT, 'quarter')
    const failing = failOpenOnce(s)
    const { res, lines } = await logged(() => acceptEnd((a) => s.editFill(typed.body.id, { ...long, ...a })), s.runId)
    expect(res.status).toBe(204)
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect(s.f.ib.fills.find((f) => f.id === typed.body.id)).toMatchObject({ shares: 10 })
    expect((await s.req('GET', `/api/ib/runs/${s.runId}/cycles`)).status).toBe(200)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  it('a correction that ends the cycle: 201 and logged', async () => {
    const { s, id } = await noBuy()
    await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
    await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 1, denominator: 10 })
    const zero = { kind: 'manual', effectiveOn: '2026-12-08', shares: 0, amountCents: 12_345 }
    const failing = failOpenOnce(s)
    const { res, lines } = await logged(() => acceptEnd((a) => correct(s, id, { ...zero, ...a })), id)
    expect(res.status).toBe(201)
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'manual', shares: 0 }])
    expect(s.f.ib.settles).toMatchObject([{ runId: id, how: 'close', endedCycle: true }])

    expect((await detail(s, id)).books.shares).toBe(0)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  it('an owner\'s split that ends the cycle: 201 and logged', async () => {
    const { s, id } = await position()
    await hold(s, id)
    const manual = (await correct(s, id, { kind: 'manual', effectiveOn: DAY, shares: 10, avgPrice: '90' })).body.id
    s.setNow(THU_AM)
    expect((await fill(s, id, 'sell', 8)).status).toBe(201)
    const body = { effectiveOn: DAY, ratioNum: 4, ratioDen: 5, replaceAnswer: manual }
    const failing = failOpenOnce(s)
    const { res, lines } = await logged(() => acceptEnd((a) => enter(s, id, { ...body, ...a })), id)
    expect(res.status).toBe(201)
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: DAY, numerator: 4, denominator: 5, source: 'owner' }])
    expect(s.f.ib.settles).toMatchObject([{ runId: id, how: 'close', endedCycle: true }])

    expect((await s.req('GET', `/api/ib/runs/${id}/cycles`)).status).toBe(200)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  it('the removal of an owner\'s split that ends the cycle: 204 and logged', async () => {
    const { s, id } = await position()
    const corrId = (await enter(s, id, THREE_FOR_TWO)).body.id
    expect((await s.req('DELETE', `/api/ib/runs/${id}/corrections/${corrId}`)).status).toBe(204)
    s.setNow(THU_AM)
    expect((await fill(s, id, 'sell', 10)).status).toBe(201)
    const failing = failOpenOnce(s)
    const { res, lines } = await logged(() => acceptEnd((a) => s.req('DELETE', `/api/ib/runs/${id}/splits/${DAY}`, a)), id)
    expect(res.status).toBe(204)
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.settles).toMatchObject([{ runId: id, how: 'close', endedCycle: true }])

    expect((await s.req('GET', `/api/ib/runs/${id}/cycles`)).status).toBe(200)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  it('a merge that ends the cycle: 204 and logged', async () => {
    const { s, id } = await paired()
    await sell(s, id, 20)
    const failing = failOpenOnce(s)
    const { res, lines } = await logged(() => acceptEnd((a) => merge(s, id, { action: 'merge', ...a })), id)
    expect(res).toEqual({ status: 204, body: null })
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect(s.f.priceSplits.map((r) => r.source)).toEqual(['provider'])
    expect(s.f.ib.settles.map((r) => [r.runId, r.how, r.endedCycle])).toEqual([[id, 'close', true]])

    expect((await s.req('GET', `/api/ib/runs/${id}/cycles`)).status).toBe(200)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })
})
