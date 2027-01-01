import { describe, test, expect } from 'bun:test'
import { TUE_AM, ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, settingsOf } from './ib-http-fixture'
import { seedRef } from './ib-day-fixture'

describe('PATCH /api/ib/runs/:id', () => {
  test('an unknown status is 400', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'x' })).toEqual({ status: 400, body: { error: 'invalid status' } })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, {})).toEqual({ status: 400, body: { error: 'invalid status' } })
  })
  test('closed runs cannot be resumed and a same-status change is refused', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).toEqual({ status: 409, body: { error: 'invalid transition' } })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).toEqual({ status: 200, body: { ok: true } })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).toEqual({ status: 409, body: { error: 'invalid transition' } })
    expect(s.f.ib.runs[0]!.status).toBe('closed')
  })
  test('a run held for a suspected split is not resumed by a status change', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    Object.assign(s.f.ib.runs[0]!, { status: 'paused', holdReason: 'split-suspected' })
    s.f.ib.holds.push({ id: 1, runId: id, fromDate: '2026-12-08', toDate: null, reason: 'split-suspected' })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).toEqual({ status: 409, body: { error: 'ib-split-hold' } })
    expect(s.f.ib.runs[0]).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds[0]!.toDate).toBeNull()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).status).toBe(200)
    expect(s.f.ib.runs[0]).toMatchObject({ status: 'closed', holdReason: null })
    expect(s.f.ib.holds[0]!.toDate).toBe('2026-12-08')
  })
})

describe('POST /api/ib/runs/:id/settings', () => {
  const full = (run: Record<string, any>, over: Record<string, unknown> = {}) => ({ ...run.settings, costPpm: run.costPpm, ...over })

  test('200 and the run holds the new values', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const run = await settingsOf(s, id)
    const res = await s.req('POST', `/api/ib/runs/${id}/settings`, full(run, { compounding: true, ladderMaxRows: 10, costPpm: 0 }))
    expect(res).toEqual({ status: 200, body: { orders: null } })
    expect(s.f.ib.runs[0]).toMatchObject({ compounding: true, ladderMaxRows: 10, costPpm: 0 })
  })
  test('a field the body leaves out keeps the stored value: a stale form changing only the volatility leaves the raised pool', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { poolCents: 1_000_000, costPpm: 300 })
    const before = await settingsOf(s, id)
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, { poolCents: 2_000_000 })).status).toBe(200)
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, { volatilityPpm: 150_000 })).status).toBe(200)
    expect(s.f.ib.runs[0]).toMatchObject({ ...before.settings, poolCents: 2_000_000, volatilityPpm: 150_000, costPpm: 300 })
    expect(s.f.ib.reverseChanges).toEqual([])
  })
  test('a body without the fee rate leaves the run\'s and the latest cycle\'s rate alone', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { costPpm: 300 })
    s.f.ib.cycles.at(-1)!.costPpm = 111
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, { compounding: true })).status).toBe(200)
    expect(s.f.ib.runs[0]).toMatchObject({ compounding: true, costPpm: 300 })
    expect(s.f.ib.cycles.at(-1)!.costPpm).toBe(111)
  })
  test('a body with none of the settings is a 400 and writes nothing, the check route too', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const before = structuredClone(s.f.ib.runs[0])
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, {})).toEqual({ status: 400, body: { error: 'invalid settings' } })
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, { reverseFrom: 'now' })).toEqual({ status: 400, body: { error: 'invalid settings' } })
    expect(await s.req('POST', `/api/ib/runs/${id}/settings/check`, {})).toEqual({ status: 400, body: { error: 'invalid settings' } })
    expect(s.f.ib.runs[0]).toEqual(before)
  })
  test('a body of splits alone over a stored threshold it does not fit is 400 invalid reverseAboveTenths and writes nothing', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { splits: 20, poolCents: 220_000, reverseAboveTenths: 150 })
    const before = structuredClone([s.f.ib.runs[0], s.f.ib.cycles, s.f.ib.reverseChanges])
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, { splits: 40 })).toEqual({ status: 400, body: { error: 'invalid reverseAboveTenths' } })
    expect([s.f.ib.runs[0], s.f.ib.cycles, s.f.ib.reverseChanges]).toEqual(before)
  })
  test('every given field is validated against the merged settings', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const run = await settingsOf(s, id)
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, { poolCents: 10 })).body).toEqual({ error: 'invalid poolCents' })
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, full(run, { firstBigPpm: 300_001 }))).body).toEqual({ error: 'invalid firstBigPpm' })
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, full(run, { costPpm: 5 }))).body).toEqual({ error: 'invalid costPpm' })
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, full(run, { splits: 25 }))).body).toEqual({ error: 'invalid splits' })
  })
  test('a new take-profit rate changes the take-profit price on the next read', async () => {
    const s = await ibSetup('2026-12-08T15:00:00Z')
    const id = await newIbRun(s, { costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await seedIbFill(s, id, 'buy', 9, 110_000n, '2026-12-07')
    await seedRef(s.f, '2026-12-08', 100_000n)
    const tp = async () => (await s.req('GET', `/api/ib/runs/${id}`)).body.plan.orders.find((o: { kind: string }) => o.kind === 'take-profit').price
    expect(await tp()).toBe('126500')
    await s.req('POST', `/api/ib/runs/${id}/settings`, full(await settingsOf(s, id), { takeProfitPpm: 200_000 }))
    expect(await tp()).toBe('132000')
  })
  test('a new split count leaves the current cycle alone', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { splits: 20, poolCents: 220_000 })
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    const unit = async () => (await s.req('GET', `/api/ib/runs/${id}`)).body.plan.budgetCents
    expect(await unit()).toBe(11_000)
    await s.req('POST', `/api/ib/runs/${id}/settings`, full(await settingsOf(s, id), { splits: 40, poolCents: 100_000 }))
    expect(await unit()).toBe(11_000)
    expect(s.f.ib.cycles[0]).toMatchObject({ splits: 20, poolCents: 220_000 })
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.run.settings).toMatchObject({ splits: 40, poolCents: 100_000 })
  })
  test('a fee change freezes an ended cycle first, so the ended cycle keeps its rate', async () => {
    const s = await ibSetup('2026-12-10T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, poolCents: 220_000, costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 10, 110_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 10, 120_000n, '2026-12-08')
    expect(s.f.ib.cycles).toHaveLength(1)
    const { id: _id, strategyKey: _k, ticker: _t, name: _n, status: _s, createdAt: _c, holdReason: _h, costPpm: _p, ...settings } = s.f.ib.runs[0]!
    const res = await s.req('POST', `/api/ib/runs/${id}/settings`, { ...settings, costPpm: 10_000 })
    expect(res.status).toBe(200)
    expect(s.f.ib.runs[0]!.costPpm).toBe(10_000)
    expect(s.f.ib.cycles.map((c) => [c.seq, c.costPpm])).toEqual([[1, 0], [2, 10_000]])
  })
  test('the fee rate is per cycle', async () => {
    const s = await ibSetup('2026-12-10T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, poolCents: 220_000, costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-09', 100_000n)
    await seedIbFill(s, id, 'buy', 10, 110_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 10, 120_000n, '2026-12-08')
    await seedRef(s.f, '2026-12-10', 100_000n)
    const before = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(before.cycle).toMatchObject({ seq: 2, costPpm: 0 })
    expect(before.plan.orders[0]).toMatchObject({ kind: 'main', price: '110000', shares: 10 })

    await s.req('POST', `/api/ib/runs/${id}/settings`, full(before.run, { costPpm: 10_000 }))
    const after = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(after.run.costPpm).toBe(10_000)
    expect(after.cycle).toMatchObject({ seq: 2, costPpm: 10_000 })
    expect(after.plan.orders[0]).toMatchObject({ kind: 'main', shares: 9 })
    const cycles = (await s.req('GET', `/api/ib/runs/${id}/cycles`)).body
    expect(cycles.map((c: { seq: number; costPpm: number }) => [c.seq, c.costPpm])).toEqual([[2, 10_000], [1, 0]])
  })
})

