import { describe, test, expect } from 'bun:test'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const TUE_AM = '2026-12-08T15:00:00Z'
const notFound = { status: 404, body: { error: 'not found' } }

const post = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/corrections`, body)
const detail = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
/** A split correction answers a recorded split: this is the record the owner's ratio entry writes first. */
const recordSplit = (s: IbSetup, numerator = 2, denominator = 1) =>
  s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator, denominator })

async function withPosition() {
  const s = await ibSetup(TUE_AM)
  const id = await newIbRun(s)
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
  return { s, id }
}

async function heldRun() {
  const { s, id } = await withPosition()
  await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
  await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
  await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: '2026-12-08', toDate: null, reason: 'split-suspected' })
  return { s, id }
}

describe('IB corrections', () => {
  test('a cash correction answers 201 and is stored', async () => {
    const { s, id } = await withPosition()
    const res = await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -500, note: 'fee difference' })
    expect(res).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
    expect(s.f.ib.corrections[0]).toMatchObject({
      runId: id, kind: 'cash', effectiveOn: '2026-12-08', amountCents: -500, note: 'fee difference', ratioNum: null, ratioDen: null, shares: null, avgPrice: null,
    })
  })

  test('GET lists the corrections newest first with the wire shape', async () => {
    const { s, id } = await withPosition()
    await recordSplit(s)
    await post(s, id, { kind: 'cash', effectiveOn: '2026-12-03', amountCents: 100 })
    await post(s, id, { kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, note: 'ex-date' })
    await post(s, id, { kind: 'manual', effectiveOn: '2026-12-04', shares: 4, avgPrice: '55.5' })
    const res = await s.req('GET', `/api/ib/runs/${id}/corrections`)
    expect(res.status).toBe(200)
    expect(res.body.map((c: any) => c.effectiveOn)).toEqual(['2026-12-08', '2026-12-04', '2026-12-03'])
    expect(res.body[0]).toEqual({
      id: s.f.ib.corrections[1]!.id, kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null,
      note: 'ex-date', createdAt: s.f.ib.corrections[1]!.createdAt, cycleSeq: 1, answersSplit: true, ratioMismatch: false, recordedRatio: null,
    })
    expect(res.body[1]).toMatchObject({ kind: 'manual', shares: 4, avgPrice: '555000', ratioNum: null, note: null, cycleSeq: 1, answersSplit: false })
    expect(res.body[2]).toMatchObject({ kind: 'cash', amountCents: 100, shares: null, avgPrice: null, answersSplit: false })
  })

  test('a cash correction of -500 lowers the books and the plan cash by 500 from its date', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
    const before = await detail(s, id)
    expect(before.books.cashCents).toBe(200_000)
    expect((await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -500 })).status).toBe(201)
    const after = await detail(s, id)
    expect(after.books.cashCents).toBe(199_500)
    expect(after.plan.cashCents).toBe(199_500)
    expect(after.books.shares).toBe(before.books.shares)
  })

  test('a manual correction replaces the shares and the average', async () => {
    const { s, id } = await withPosition()
    expect((await detail(s, id)).books).toMatchObject({ shares: 10, avg: '1000000' })
    expect((await post(s, id, { kind: 'manual', effectiveOn: '2026-12-08', shares: 4, avgPrice: '50' })).status).toBe(201)
    expect((await detail(s, id)).books).toMatchObject({ shares: 4, avg: '500000' })
    expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'manual', shares: 4, avgPrice: 500_000n })
  })

  test('a 2 / 1 split doubles the shares and halves the average', async () => {
    const { s, id } = await withPosition()
    expect((await detail(s, id)).books).toMatchObject({ shares: 10, avg: '1000000' })
    await recordSplit(s)
    expect((await post(s, id, { kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    expect((await detail(s, id)).books).toMatchObject({ shares: 20, avg: '500000' })
    expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'split', ratioNum: 2, ratioDen: 1 })
  })

  test('a note is stored as sent, and an empty note or none is stored as null', async () => {
    const { s, id } = await withPosition()
    await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: 1, note: '' })
    await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: 1, note: null })
    await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: 1 })
    await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: 1, note: 'n'.repeat(255) })
    expect(s.f.ib.corrections.map((c) => c.note)).toEqual([null, null, null, 'n'.repeat(255)])
  })

  test('the limits are accepted', async () => {
    const { s, id } = await withPosition()
    for (const body of [
      { kind: 'cash', effectiveOn: '2026-12-08', amountCents: 2_147_483_647 }, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -1 },
      { kind: 'manual', effectiveOn: '2026-12-08', shares: 1, avgPrice: '0.0001' }, { kind: 'manual', effectiveOn: '2026-12-08', shares: 2_147_483_647, avgPrice: '1' },
    ]) expect((await post(s, id, body)).status).toBe(201)
  })

  test('a split is booked with the recorded ratio, whatever its size', async () => {
    const { s, id } = await withPosition()
    await recordSplit(s, 1500, 1)
    expect((await post(s, id, { kind: 'split', effectiveOn: '2026-12-08' })).status).toBe(201)
    expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'split', ratioNum: 1500, ratioDen: 1 })
    expect((await detail(s, id)).books.shares).toBe(15_000)
  })

  const base = { effectiveOn: '2026-12-08' }
  const bad: [string, Record<string, unknown>][] = [
    ['invalid-kind', { kind: 'x' }], ['invalid-kind', {}], ['invalid-kind', { kind: 5 }],
    ['invalid-date', { kind: 'cash', amountCents: 1, effectiveOn: undefined }], ['invalid-date', { kind: 'cash', amountCents: 1, effectiveOn: '2026-02-30' }],
    ['invalid-date', { kind: 'split', ratioNum: 2, ratioDen: 1, effectiveOn: '12/08' }], ['invalid-date', { kind: 'manual', shares: 1, avgPrice: '1', effectiveOn: 5 }],
    ['invalid-date', { kind: 'none', effectiveOn: 'tomorrow' }],
    ['correction-date-in-future', { kind: 'cash', amountCents: 1, effectiveOn: '2026-12-09' }],
    ['correction-date-in-future', { kind: 'split', ratioNum: 2, ratioDen: 1, effectiveOn: '2026-12-09' }],
    ['correction-date-in-future', { kind: 'none', effectiveOn: '2026-12-09' }],
    ['ib-no-recorded-split', { kind: 'split', ratioNum: 2, ratioDen: 1 }], ['ib-no-recorded-split', { kind: 'split' }],
    ['ib-no-recorded-split', { kind: 'split', ratioNum: 0, ratioDen: 1 }], ['ib-no-recorded-split', { kind: 'split', ratioNum: 2, ratioDen: 2 }],
    ['invalid-shares', { kind: 'manual', shares: 0, avgPrice: '1' }], ['invalid-shares', { kind: 'manual', shares: 1.5, avgPrice: '1' }],
    ['invalid-shares', { kind: 'manual', shares: -1, avgPrice: '1' }], ['invalid-shares', { kind: 'manual', shares: '3', avgPrice: '1' }],
    ['invalid-shares', { kind: 'manual', shares: 2_147_483_648, avgPrice: '1' }], ['invalid-shares', { kind: 'manual', avgPrice: '1' }],
    ['invalid-price', { kind: 'manual', shares: 1, avgPrice: '0' }], ['invalid-price', { kind: 'manual', shares: 1, avgPrice: '-1' }],
    ['invalid-price', { kind: 'manual', shares: 1, avgPrice: 5 }], ['invalid-price', { kind: 'manual', shares: 1, avgPrice: 'x' }],
    ['invalid-price', { kind: 'manual', shares: 1, avgPrice: '1.00001' }], ['invalid-price', { kind: 'manual', shares: 1 }],
    ['invalid-amount', { kind: 'cash', amountCents: 0 }], ['invalid-amount', { kind: 'cash', amountCents: 1.5 }], ['invalid-amount', { kind: 'cash', amountCents: '5' }],
    ['invalid-amount', { kind: 'cash', amountCents: 2_147_483_648 }], ['invalid-amount', { kind: 'cash', amountCents: -2_147_483_648 }],
    ['invalid-amount', { kind: 'cash' }],
    ['invalid-note', { kind: 'cash', amountCents: 1, note: 5 }], ['invalid-note', { kind: 'cash', amountCents: 1, note: 'n'.repeat(256) }],
    ['invalid-note', { kind: 'split', ratioNum: 2, ratioDen: 1, note: {} }], ['invalid-note', { kind: 'none', note: 5 }],
    ['ib-before-start', { kind: 'cash', amountCents: 1, effectiveOn: '2026-11-30' }],
    ['ib-before-start', { kind: 'manual', shares: 1, avgPrice: '1', effectiveOn: '2026-11-30' }],
  ]
  for (const [error, body] of bad) {
    test(`${error} ${JSON.stringify(body)} is refused and changes nothing`, async () => {
      const { s, id } = await withPosition()
      expect(await post(s, id, { ...base, ...body })).toEqual({ status: 422, body: { error } })
      expect(s.f.ib.corrections).toHaveLength(0)
    })
  }

  test('ib-negative-shares: a manual correction below what a later sell needs', async () => {
    const { s, id } = await withPosition()
    await seedIbFill(s, id, 'sell', 10, 1_100_000n, '2026-12-04')
    const res = await post(s, id, { kind: 'manual', effectiveOn: '2026-12-03', shares: 1, avgPrice: '100' })
    expect(res).toEqual({ status: 422, body: { error: 'ib-negative-shares' } })
    expect(s.f.ib.corrections).toHaveLength(0)
  })

  test('ib-negative-cash: a withdrawal larger than the cash', async () => {
    const { s, id } = await withPosition()
    const res = await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -2_000_000 })
    expect(res).toEqual({ status: 422, body: { error: 'ib-negative-cash' } })
    expect(s.f.ib.corrections).toHaveLength(0)
  })

  test('404 for a run that does not exist', async () => {
    const s = await ibSetup(TUE_AM)
    expect(await post(s, 999_999, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: 1 })).toEqual(notFound)
    expect(await s.req('GET', '/api/ib/runs/999999/corrections')).toEqual(notFound)
    expect(await s.req('GET', '/api/ib/runs/x/corrections')).toEqual(notFound)
  })

  test('corrections cannot be edited', async () => {
    const { s, id } = await withPosition()
    const cid = (await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: 1 })).body.id
    for (const method of ['PUT', 'PATCH']) {
      const res = await s.app.request(`/api/ib/runs/${id}/corrections/${cid}`, { method, headers: s.auth })
      expect(res.status).toBe(404)
    }
    expect(s.f.ib.corrections).toHaveLength(1)
  })

  describe('a run held for a suspected split', () => {
    const answered = async (s: IbSetup, id: number) => {
      const run = s.f.ib.runs.find((r) => r.id === id)!
      expect(run).toMatchObject({ status: 'active', holdReason: null })
      expect(s.f.ib.holds).toMatchObject([{ fromDate: '2026-12-08', toDate: '2026-12-08', reason: 'split-suspected' }])
      const d = await detail(s, id)
      expect(d.plan.blocked).toBeNull()
      expect(d.plan.orders.length).toBeGreaterThan(0)
      expect(d.splitHold).toBeNull()
    }

    test('none without a date is dated the previous trading day of the hold and clears it', async () => {
      const { s, id } = await heldRun()
      expect(await post(s, id, { kind: 'none', note: 'false alarm' })).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
      expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'none', effectiveOn: '2026-12-07', note: 'false alarm', shares: null, amountCents: null })
      await answered(s, id)
    })

    test('none with a date uses it', async () => {
      const { s, id } = await heldRun()
      expect((await post(s, id, { kind: 'none', effectiveOn: '2026-12-04' })).status).toBe(201)
      expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'none', effectiveOn: '2026-12-04' })
      await answered(s, id)
    })

    test('a split clears the hold', async () => {
      const { s, id } = await heldRun()
      await recordSplit(s)
      expect((await post(s, id, { kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 })).status).toBe(201)
      await answered(s, id)
    })

    test('a manual correction clears the hold', async () => {
      const { s, id } = await heldRun()
      expect((await post(s, id, { kind: 'manual', effectiveOn: '2026-12-08', shares: 4, avgPrice: '100' })).status).toBe(201)
      await answered(s, id)
    })

    test('a cash correction leaves the run held', async () => {
      const { s, id } = await heldRun()
      expect((await post(s, id, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -100 })).status).toBe(201)
      expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(s.f.ib.holds).toMatchObject([{ toDate: null }])
    })

    test('a refused correction leaves the run held', async () => {
      const { s, id } = await heldRun()
      expect(await post(s, id, { kind: 'split', effectiveOn: '2026-12-08' })).toEqual({ status: 422, body: { error: 'ib-no-recorded-split' } })
      expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
      expect(s.f.ib.holds).toMatchObject([{ toDate: null }])
    })

    test('a hold from the first day of the cycle is answered by a none dated before the cycle', async () => {
      const s = await ibSetup('2026-12-05T15:00:00Z')
      const id = await newIbRun(s)
      expect(s.f.ib.cycles[0]!.startDate).toBe('2026-12-05')
      s.setNow('2026-12-07T15:00:00Z')
      await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
      await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: '2026-12-07', toDate: null, reason: 'split-suspected' })
      expect(await post(s, id, { kind: 'none' })).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
      expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'none', effectiveOn: '2026-12-04' })
      expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
      expect(s.f.ib.holds).toMatchObject([{ toDate: '2026-12-07' }])
      const list = await s.req('GET', `/api/ib/runs/${id}/corrections`)
      expect(list.body).toMatchObject([{ kind: 'none', effectiveOn: '2026-12-04', cycleSeq: 1 }])
      expect((await s.req('GET', `/api/ib/runs/${id}`)).status).toBe(200)
    })

    test('a hold from the first day of cycle 2 is answered without touching cycle 2', async () => {
      const s = await ibSetup('2026-12-07T15:00:00Z')
      const id = await newIbRun(s, { splits: 20, costPpm: 0 })
      const day = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => ({ side, shares, price, fee: '0', filledOn })
      await s.req('POST', `/api/ib/runs/${id}/fills`, day('buy', 9, '110', '2026-12-07'))
      s.setNow('2026-12-08T15:00:00Z')
      await s.req('POST', `/api/ib/runs/${id}/fills`, day('sell', 9, '120', '2026-12-08'))
      s.setNow('2026-12-09T15:00:00Z')
      await s.req('POST', `/api/ib/runs/${id}/fills`, day('buy', 1, '100', '2026-12-09'))
      expect(s.f.ib.cycles).toHaveLength(2)
      expect(s.f.ib.cycles[1]!.startDate).toBe('2026-12-09')
      await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
      await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: '2026-12-09', toDate: null, reason: 'split-suspected' })
      const before = structuredClone({ fills: s.f.ib.fills, cycles: s.f.ib.cycles })
      expect((await post(s, id, { kind: 'none' })).status).toBe(201)
      expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'none', effectiveOn: '2026-12-08' })
      expect(structuredClone({ fills: s.f.ib.fills, cycles: s.f.ib.cycles })).toEqual(before)
      expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
      expect((await s.req('GET', `/api/ib/runs/${id}/corrections`)).body).toMatchObject([{ kind: 'none', cycleSeq: 1 }])
    })

    test('after the close the hold ends on the next trading day', async () => {
      const { s, id } = await heldRun()
      s.setNow('2026-12-08T22:00:00Z')
      await post(s, id, { kind: 'none' })
      expect(s.f.ib.holds).toMatchObject([{ toDate: '2026-12-09' }])
    })
  })

  test('none on a run that is not held answers ib-no-split-hold', async () => {
    const { s, id } = await withPosition()
    expect(await post(s, id, { kind: 'none' })).toEqual({ status: 422, body: { error: 'ib-no-split-hold' } })
    expect(await post(s, id, { kind: 'none', effectiveOn: '2026-12-04' })).toEqual({ status: 422, body: { error: 'ib-no-split-hold' } })
    expect(s.f.ib.corrections).toHaveLength(0)
  })

  test('a split or manual correction on a run that is not held leaves the status alone', async () => {
    const { s, id } = await withPosition()
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    await recordSplit(s)
    expect((await post(s, id, { kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'paused', holdReason: null })
    expect(s.f.ib.holds).toMatchObject([{ reason: 'owner', toDate: null }])
  })
})
