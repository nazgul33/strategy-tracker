import { describe, test, expect } from 'bun:test'
import { endsBody } from './ib-accept-end'
import { ibSetup, newIbRun, startCycleOn, type IbSetup } from './ib-http-fixture'

const FRI_AM = '2026-12-11T15:00:00Z'
const D1 = '2026-12-01'
const D2 = '2026-12-02'
const D3 = '2026-12-03'
const D4 = '2026-12-04'
const D7 = '2026-12-07'
const D8 = '2026-12-08'

const fill = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => ({ side, shares, price, fee: '0.05', filledOn, orderKind: side === 'buy' ? 'main' : 'quarter' })
const post = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/fills`, body)
const put = (s: IbSetup, id: number, fillId: number, body: unknown) => s.req('PUT', `/api/ib/runs/${id}/fills/${fillId}`, body)
const del = (s: IbSetup, id: number, fillId: number, body: unknown = {}) => s.req('DELETE', `/api/ib/runs/${id}/fills/${fillId}`, body)
const snapshot = (s: IbSetup) => structuredClone({ fills: s.f.ib.fills, cycles: s.f.ib.cycles, corrections: s.f.ib.corrections, settles: s.f.ib.settles, settled: s.f.ib.settled })

/** The issue's run: buy 10 D1, buy 10 D2, sell 15 D3, buy 3 D4 (8 held). */
async function newRun() {
  const s = await ibSetup(FRI_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, D1)
  const d1 = (await post(s, id, fill('buy', 10, '10', D1))).body.id
  const d2 = (await post(s, id, fill('buy', 10, '10', D2))).body.id
  const d3 = (await post(s, id, fill('sell', 15, '12', D3))).body.id
  const d4 = (await post(s, id, fill('buy', 3, '10', D4))).body.id
  return { s, id, d1, d2, d3, d4 }
}

describe('a correction that ends the cycle before a later fill', () => {
  test('without rebookLater the refusal lists the later fills and the end morning, and nothing changes', async () => {
    const { s, id, d2, d4 } = await newRun()
    const before = snapshot(s)
    expect(await put(s, id, d2, fill('buy', 5, '10', D2))).toEqual({ status: 422, body: { error: 'ib-fill-after-cycle-end', endsOn: D4, later: [d4], movable: true } })
    expect(snapshot(s)).toEqual(before)
  })

  test('rebookLater alone asks for the cycle end first (409, naming the fills it moves) and writes nothing', async () => {
    const { s, id, d2, d4 } = await newRun()
    const before = snapshot(s)
    expect(await put(s, id, d2, { ...fill('buy', 5, '10', D2), rebookLater: true })).toEqual({ status: 409, body: { ...endsBody(D4, 1, []), later: [d4] } })
    expect(snapshot(s)).toEqual(before)
  })

  test('an edit with rebookLater and the accepted end moves the later fill into cycle 2, and its pool is right', async () => {
    const { s, id, d2, d4 } = await newRun()
    const asked = await put(s, id, d2, { ...fill('buy', 5, '10', D2), rebookLater: true })
    const done = await put(s, id, d2, { ...fill('buy', 5, '10', D2), rebookLater: true, acceptCycleEnd: asked.body.token })
    expect(done).toEqual({ status: 204, body: null })
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: D4, poolCents: 200_000, surplusCents: 2_985 })
    const fills = (await s.req('GET', `/api/ib/runs/${id}/fills`)).body
    expect(fills.map((f: any) => [f.filledOn.slice(0, 10), f.side, f.shares, f.cycleSeq])).toEqual([[D4, 'buy', 3, 2], [D3, 'sell', 15, 1], [D2, 'buy', 5, 1], [D1, 'buy', 10, 1]])
    const moved = fills[0]
    expect(moved.id).not.toBe(d4)
    expect(moved).toMatchObject({ price: '100000', fee: 5, orderKind: 'main', source: 'manual', dayPart: 'close' })
    const detail = await s.req('GET', `/api/ib/runs/${id}`)
    expect(detail.body.cycle).toMatchObject({ seq: 2, startDate: D4 })
    expect(detail.body.books.shares).toBe(3)
    const cycles = (await s.req('GET', `/api/ib/runs/${id}/cycles`)).body
    expect(cycles.map((c: any) => [c.seq, c.ended])).toEqual([[2, false], [1, true]])
  })

  test('adding the sell-out with rebookLater moves the later buy and answers the new fill id', async () => {
    const s = await ibSetup(FRI_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, D1)
    await post(s, id, fill('buy', 10, '10', D1))
    await post(s, id, fill('buy', 3, '10', D4))
    const sell = fill('sell', 10, '12', D3)
    expect(await post(s, id, sell)).toMatchObject({ status: 422, body: { error: 'ib-fill-after-cycle-end', endsOn: D4 } })
    const asked = await post(s, id, { ...sell, rebookLater: true })
    expect(asked.status).toBe(409)
    const done = await post(s, id, { ...sell, rebookLater: true, acceptCycleEnd: asked.body.token })
    expect(done.status).toBe(201)
    expect(s.f.ib.fills.find((f) => f.id === done.body.id)).toMatchObject({ side: 'sell', filledOn: D3 })
    const fills = (await s.req('GET', `/api/ib/runs/${id}/fills`)).body
    expect(fills.map((f: any) => [f.filledOn.slice(0, 10), f.side, f.cycleSeq])).toEqual([[D4, 'buy', 2], [D3, 'sell', 1], [D1, 'buy', 1]])
  })

  test('deleting a buy with rebookLater moves the later fills, in their order', async () => {
    const s = await ibSetup(FRI_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, D1)
    await post(s, id, fill('buy', 4, '10', D1))
    const extra = (await post(s, id, fill('buy', 1, '10', D1))).body.id
    await post(s, id, fill('sell', 4, '12', D3))
    const first = (await post(s, id, fill('buy', 2, '10', D4))).body.id
    const second = (await post(s, id, fill('sell', 1, '12', D4))).body.id
    const refused = await del(s, id, extra)
    expect(refused).toEqual({ status: 422, body: { error: 'ib-fill-after-cycle-end', endsOn: D4, later: [first, second], movable: true } })
    const asked = await del(s, id, extra, { rebookLater: true })
    expect(asked.status).toBe(409)
    expect(await del(s, id, extra, { rebookLater: true, acceptCycleEnd: asked.body.token })).toEqual({ status: 204, body: null })
    const rows = s.f.ib.fills.filter((f) => f.runId === id)
    expect(rows.map((f) => [f.filledOn, f.side, f.shares]).sort()).toEqual([[D1, 'buy', 4], [D3, 'sell', 4], [D4, 'buy', 2], [D4, 'sell', 1]].sort())
    const moved = rows.filter((f) => f.filledOn === D4).sort((a, b) => a.id - b.id)
    expect(moved.map((f) => f.side)).toEqual(['buy', 'sell'])
    expect(s.f.ib.cycles).toHaveLength(2)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.books.shares).toBe(1)
  })

  test('only fills move: a correction dated on or after the end morning stays where it is', async () => {
    const { s, id, d2 } = await newRun()
    await s.f.repos.ibCorrectionRepo.insert({ runId: id, kind: 'cash', effectiveOn: D4, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: 10_000, note: null })
    const asked = await put(s, id, d2, { ...fill('buy', 5, '10', D2), rebookLater: true })
    expect(asked.status).toBe(409)
    expect((await put(s, id, d2, { ...fill('buy', 5, '10', D2), rebookLater: true, acceptCycleEnd: asked.body.token })).status).toBe(204)
    expect(s.f.ib.corrections).toHaveLength(1)
    expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'cash', effectiveOn: D4, amountCents: 10_000 })
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: D4 })
  })

  test('a failure while the later fills are booked again rolls the whole write back', async () => {
    const { s, id, d2 } = await newRun()
    const asked = await put(s, id, d2, { ...fill('buy', 5, '10', D2), rebookLater: true })
    const real = s.f.repos.ibFillRepo.rebook
    s.f.repos.ibFillRepo.rebook = async (runId, plan) => real(runId, { ...plan, moved: plan.moved.map((m) => ({ ...m, shares: 2 ** 31 })) })
    const before = snapshot(s)
    const failed = await put(s, id, d2, { ...fill('buy', 5, '10', D2), rebookLater: true, acceptCycleEnd: asked.body.token }).catch(() => ({ status: 500 }))
    expect(failed.status).toBe(500)
    expect(snapshot(s)).toEqual(before)
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('a request without rebookLater is still refused after the end is accepted by a token', async () => {
    const { s, id, d2 } = await newRun()
    const asked = await put(s, id, d2, { ...fill('buy', 5, '10', D2), rebookLater: true })
    const before = snapshot(s)
    expect(await put(s, id, d2, { ...fill('buy', 5, '10', D2), acceptCycleEnd: asked.body.token })).toMatchObject({ status: 422, body: { error: 'ib-fill-after-cycle-end' } })
    expect(snapshot(s)).toEqual(before)
  })

  test('an edit that moves its own fill past the end morning books that fill again in the next cycle', async () => {
    const s = await ibSetup(FRI_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, D1)
    await post(s, id, fill('buy', 10, '10', D1))
    const mid = (await post(s, id, fill('buy', 5, '10', D2))).body.id
    await post(s, id, fill('sell', 10, '12', D3))
    const moved = { ...fill('buy', 5, '10', D7), rebookLater: true }
    expect(await put(s, id, mid, { ...moved, rebookLater: undefined })).toEqual({ status: 422, body: { error: 'ib-fill-after-cycle-end', endsOn: D4, later: [mid], movable: true } })
    const asked = await put(s, id, mid, moved)
    expect(asked.status).toBe(409)
    expect(await put(s, id, mid, { ...moved, acceptCycleEnd: asked.body.token })).toEqual({ status: 204, body: null })
    expect(s.f.ib.fills.find((f) => f.id === mid)).toBeUndefined()
    const fills = (await s.req('GET', `/api/ib/runs/${id}/fills`)).body
    expect(fills.map((f: any) => [f.filledOn, f.side, f.shares, f.cycleSeq])).toEqual([[D7, 'buy', 5, 2], [D3, 'sell', 10, 1], [D1, 'buy', 10, 1]])
  })

  test('assumed and capture fills dated on or after the end morning move with their source, order kind and order price', async () => {
    const s = await ibSetup(FRI_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, D1)
    const row = (side: 'buy' | 'sell', shares: number, filledOn: string, over: Record<string, unknown> = {}) =>
      s.f.repos.ibFillRepo.insert({ runId: id, side, shares, price: 100_000n, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null, ...over } as any)
    await row('buy', 10, D1)
    const mid = await row('buy', 10, D2)
    await row('sell', 15, D3)
    const cap = await row('buy', 2, D4, { source: 'capture', orderKind: 'ladder', orderPrice: 99_000n, dayPart: 'after-close' })
    const asm = await row('buy', 1, D7, { source: 'assumed', orderKind: 'main', orderPrice: 98_000n })
    const body = { ...fill('buy', 5, '10', D2), rebookLater: true }
    const asked = await put(s, id, mid, body)
    expect(asked).toMatchObject({ status: 409, body: { later: [cap, asm] } })
    expect((await put(s, id, mid, { ...body, acceptCycleEnd: asked.body.token })).status).toBe(204)
    const moved = s.f.ib.fills.filter((f) => f.id > s.f.ib.cycles[1]!.openFillId).sort((a, b) => a.id - b.id)
    expect(moved.map((f) => [f.filledOn, f.source, f.orderKind, f.orderPrice, f.dayPart])).toEqual([
      [D4, 'capture', 'ladder', 99_000n, 'after-close'], [D7, 'assumed', 'main', 98_000n, 'close'],
    ])
    expect(moved.every((f) => f.id > s.f.ib.cycles[1]!.openFillId)).toBe(true)
  })

  test('rebookLater on a write that passes the checks changes nothing about it', async () => {
    const { s, id, d2 } = await newRun()
    expect(await put(s, id, d2, { ...fill('buy', 12, '10', D2), rebookLater: true })).toEqual({ status: 204, body: null })
    expect(s.f.ib.cycles).toHaveLength(1)
  })
})

/** The review's scenario: the moved fills would end cycle 2 themselves (buy 3 D4, sell 3 D7), with a buy dated D8 after that end. */
describe('moved fills that would end the next cycle', () => {
  async function secondEnd() {
    const r = await newRun()
    const d7 = (await post(r.s, r.id, fill('sell', 3, '12', D7))).body.id
    const d8 = (await post(r.s, r.id, fill('buy', 1, '10', D8))).body.id
    return { ...r, d7, d8 }
  }

  test('without rebookLater the refusal says the fills cannot move', async () => {
    const { s, id, d2, d4, d7, d8 } = await secondEnd()
    expect(await put(s, id, d2, fill('buy', 5, '10', D2))).toEqual({ status: 422, body: { error: 'ib-fill-after-cycle-end', endsOn: D4, later: [d4, d7, d8], movable: false } })
  })

  test('with rebookLater, with or without the token, it is refused 422 ib-rebook-ends-next-cycle with the second end, and nothing changes', async () => {
    const { s, id, d2 } = await secondEnd()
    const before = snapshot(s)
    const body = { ...fill('buy', 5, '10', D2), rebookLater: true }
    expect(await put(s, id, d2, body)).toEqual({ status: 422, body: { error: 'ib-rebook-ends-next-cycle', endsOn: D8 } })
    expect(await put(s, id, d2, { ...body, acceptCycleEnd: '0123456789ab' })).toEqual({ status: 422, body: { error: 'ib-rebook-ends-next-cycle', endsOn: D8 } })
    expect(snapshot(s)).toEqual(before)
    expect(s.f.ib.cycles).toHaveLength(1)
  })
})

describe('moved fills that the next cycle cannot pay for', () => {
  // Pool $2000. Cycle 1 holds the spare $150 of its cash, but cycle 2 opens on the $2000 pool alone: the 208 shares ($2080) do not fit there.
  test('are refused with the books code, and nothing changes; without rebookLater the refusal says they cannot move', async () => {
    const s = await ibSetup(FRI_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, D1)
    await post(s, id, fill('buy', 10, '10', D1))
    const d2 = (await post(s, id, fill('buy', 10, '10', D2))).body.id
    await post(s, id, fill('sell', 15, '20', D3))
    const d4 = (await post(s, id, fill('buy', 208, '10', D4))).body.id
    const before = snapshot(s)
    const edit = fill('buy', 5, '10', D2)
    expect(await put(s, id, d2, edit)).toEqual({ status: 422, body: { error: 'ib-fill-after-cycle-end', endsOn: D4, later: [d4], movable: false } })
    expect(await put(s, id, d2, { ...edit, rebookLater: true })).toEqual({ status: 422, body: { error: 'ib-negative-cash' } })
    expect(snapshot(s)).toEqual(before)
    expect(s.f.ib.cycles).toHaveLength(1)
  })
})
