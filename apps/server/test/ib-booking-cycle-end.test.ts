import { describe, test, expect } from 'bun:test'
import { acceptEnd, endsBody } from './ib-accept-end'
import { ibSetup, newIbRun, seedIbCorrection, startCycleOn, type IbSetup } from './ib-http-fixture'

const MON_AM = '2026-12-07T15:00:00Z'
const WED_AM = '2026-12-09T15:00:00Z'

const fill = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => ({ side, shares, price, fee: '0', filledOn })
const snapshot = (s: IbSetup) => structuredClone({ fills: s.f.ib.fills, cycles: s.f.ib.cycles, corrections: s.f.ib.corrections, holds: s.f.ib.holds })
const post = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/fills`, body)
/** The sell-out of 4 on 12-08 with the owner's acceptance of the cycle end: the token the 409 names. */
const sellOutAccepted = (s: IbSetup, id: number) => acceptEnd((a) => post(s, id, { ...fill('sell', 4, '120', '2026-12-08'), ...a }))
/** `movable`: a typed fill's add, edit or delete says whether `rebookLater` can move the later fills; other writes do not. */
const refusedWith = (later: number[], movable?: boolean) => ({ status: 422, body: { error: 'ib-fill-after-cycle-end', endsOn: '2026-12-09', later, ...(movable === undefined ? {} : { movable }) } })

async function newRun() {
  const s = await ibSetup(WED_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, '2026-12-07')
  return { s, id }
}

describe('a fill change that would end the cycle before a booked fill', () => {
  test('editing the sell to a sell-out while a later buy is booked is refused and changes nothing', async () => {
    const { s, id } = await newRun()
    await post(s, id, fill('buy', 4, '110', '2026-12-07'))
    const sell = (await post(s, id, fill('sell', 3, '120', '2026-12-08'))).body.id
    const wed = (await post(s, id, fill('buy', 2, '100', '2026-12-09'))).body.id
    const before = snapshot(s)
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 4, '120', '2026-12-08'))).toEqual(refusedWith([wed], true))
    expect(snapshot(s)).toEqual(before)
    expect(s.f.ib.cycles).toHaveLength(1)
    const detail = await s.req('GET', `/api/ib/runs/${id}`)
    expect(detail.body.cycle.seq).toBe(1)
    expect(detail.body.books.shares).toBe(3)
  })

  test('a sell-out typed after a later buy is refused; once the later buy is deleted it is accepted and the buy added again lands in cycle 2', async () => {
    const { s, id } = await newRun()
    await post(s, id, fill('buy', 4, '110', '2026-12-07'))
    const wed = (await post(s, id, fill('buy', 2, '100', '2026-12-09'))).body.id
    const before = snapshot(s)
    expect(await post(s, id, fill('sell', 4, '120', '2026-12-08'))).toEqual(refusedWith([wed], true))
    expect(snapshot(s)).toEqual(before)

    expect((await s.req('DELETE', `/api/ib/runs/${id}/fills/${wed}`)).status).toBe(204)
    expect((await sellOutAccepted(s, id)).status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect((await post(s, id, fill('buy', 2, '100', '2026-12-09'))).status).toBe(201)
    const detail = await s.req('GET', `/api/ib/runs/${id}`)
    expect(detail.body.cycle).toMatchObject({ seq: 2, startDate: '2026-12-09' })
    expect(detail.body.books.shares).toBe(2)
  })

  test('deleting a buy so that an earlier sell becomes a sell-out is refused while a later fill is booked', async () => {
    const { s, id } = await newRun()
    const first = (await post(s, id, fill('buy', 4, '110', '2026-12-07'))).body.id
    const extra = (await post(s, id, fill('buy', 1, '110', '2026-12-07'))).body.id
    await post(s, id, fill('sell', 4, '120', '2026-12-08'))
    const wed = (await post(s, id, fill('buy', 2, '100', '2026-12-09'))).body.id
    const before = snapshot(s)
    expect(await s.req('DELETE', `/api/ib/runs/${id}/fills/${extra}`)).toEqual(refusedWith([wed], true))
    expect(await s.req('DELETE', `/api/ib/runs/${id}/fills/${first}`)).toEqual({ status: 422, body: { error: 'ib-negative-shares' } })
    expect(snapshot(s)).toEqual(before)
  })

  test('a manual correction that would end the cycle before a booked fill is refused', async () => {
    const { s, id } = await newRun()
    await post(s, id, fill('buy', 4, '110', '2026-12-07'))
    await post(s, id, fill('sell', 3, '120', '2026-12-08'))
    const wed = (await post(s, id, fill('buy', 2, '100', '2026-12-09'))).body.id
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
    const before = snapshot(s)
    const body = { kind: 'manual', effectiveOn: '2026-12-08', shares: 3, avgPrice: '110' }
    expect(await s.req('POST', `/api/ib/runs/${id}/corrections`, body)).toEqual(refusedWith([wed]))
    expect(snapshot(s)).toEqual(before)
  })

  test('a sell-out followed after the freeze by a buy dated the next day still lands in cycle 2', async () => {
    const { s, id } = await newRun()
    await post(s, id, fill('buy', 4, '110', '2026-12-07'))
    await sellOutAccepted(s, id)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect((await post(s, id, fill('buy', 2, '100', '2026-12-09'))).status).toBe(201)
    const fills = await s.req('GET', `/api/ib/runs/${id}/fills`)
    expect(fills.body.map((f: any) => f.cycleSeq)).toEqual([2, 1, 1])
  })

  test('a same-day buy and sell-out typed buy first keep the cycle open', async () => {
    const { s, id } = await newRun()
    await post(s, id, fill('buy', 4, '110', '2026-12-07'))
    expect((await post(s, id, fill('buy', 1, '100', '2026-12-08'))).status).toBe(201)
    expect((await post(s, id, fill('sell', 4, '120', '2026-12-08'))).status).toBe(201)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.books.shares).toBe(1)
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('a same-day sell-out typed sell first answers 409; once accepted, the buy of that day answers 422 ib-cycle-closed', async () => {
    const { s, id } = await newRun()
    await post(s, id, fill('buy', 4, '110', '2026-12-07'))
    const before = snapshot(s)
    expect(await post(s, id, fill('sell', 4, '120', '2026-12-08'))).toEqual({ status: 409, body: endsBody('2026-12-09', 1, []) })
    expect(snapshot(s)).toEqual(before)
    expect((await sellOutAccepted(s, id)).status).toBe(201)
    expect(await post(s, id, fill('buy', 1, '100', '2026-12-08'))).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
  })
})

describe('a sell-out on an assumed split', () => {
  // 10 shares bought at 100.00, a 2-for-1 split recorded for 2026-12-03 and not answered, 20 shares sold at 60.00.
  async function waitingRun() {
    const s = await ibSetup(MON_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await post(s, id, fill('buy', 10, '100', '2026-12-02'))
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 }, [])
    const sell = (await post(s, id, fill('sell', 20, '60', '2026-12-04'))).body.id
    return { s, id, sell }
  }

  test('opens no cycle: the run page shows the plan as unsettled and there is nothing to resend', async () => {
    const { s, id } = await waitingRun()
    expect(s.f.ib.cycles).toHaveLength(1)
    const detail = await s.req('GET', `/api/ib/runs/${id}`)
    expect(detail.body.cycle).toMatchObject({ seq: 1, ended: false })
    expect(detail.body.books.shares).toBe(0)
    expect(detail.body.plan).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended', orders: [] })
    expect((await s.req('GET', '/api/ib/runs')).body[0]).toMatchObject({ id, cycleSeq: 1, kind: 'cycle-ended' })
    expect(await s.req('POST', `/api/ib/runs/${id}/resend`, {})).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(s.f.ib.logs).toEqual([])
  })

  test('the sell can still be edited, and the answer opens cycle 2 on the books of the booked fills', async () => {
    const { s, id, sell } = await waitingRun()
    expect((await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 19, '60', '2026-12-04'))).status).toBe(204)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.books.shares).toBe(1)
    expect((await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 20, '60', '2026-12-04'))).status).toBe(204)
    expect(s.f.ib.cycles).toHaveLength(1)

    expect((await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'split', effectiveOn: '2026-12-03', ...a }))).status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-07', openFillId: sell, poolCents: 200_000, surplusCents: 20_000 })
    const detail = await s.req('GET', `/api/ib/runs/${id}`)
    expect(detail.body.cycle.seq).toBe(2)
    expect(detail.body.plan.kind).toBe('first-buy')
    const cycles = await s.req('GET', `/api/ib/runs/${id}/cycles`)
    expect(cycles.body.map((c: any) => [c.seq, c.ended, c.realizedCents])).toEqual([[2, false, 0], [1, true, 20_000]])
  })
})

describe('a correction dated on the end morning', () => {
  test('belongs to the new cycle only, and is counted once', async () => {
    const { s, id } = await newRun()
    await post(s, id, fill('buy', 4, '110', '2026-12-07'))
    await seedIbCorrection(s, id, { kind: 'cash', effectiveOn: '2026-12-09', amountCents: 10_000 })
    expect((await sellOutAccepted(s, id)).status).toBe(201)

    expect(s.f.ib.cycles).toHaveLength(2)
    const [one, two] = s.f.ib.cycles
    expect(one).toMatchObject({ seq: 1, poolCents: 200_000 })
    expect(two).toMatchObject({ seq: 2, startDate: '2026-12-09', poolCents: 200_000, surplusCents: 4_000 })
    const detail = await s.req('GET', `/api/ib/runs/${id}`)
    expect(detail.body.cycle.seq).toBe(2)
    expect(detail.body.books).toMatchObject({ cashCents: 210_000, surplusCents: 4_000 })
    expect(detail.body.books.cashCents + detail.body.books.surplusCents).toBe(200_000 - 44_000 + 48_000 + 10_000)
    expect((await s.req('GET', `/api/ib/runs/${id}/corrections`)).body[0]).toMatchObject({ effectiveOn: '2026-12-09', cycleSeq: 2 })
  })
})
