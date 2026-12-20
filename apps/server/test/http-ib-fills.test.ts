import { describe, test, expect } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { ibSetup, newIbRun, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const TUE_AM = '2026-12-08T15:00:00Z'
const BUY = { side: 'buy', shares: 3, price: '110', fee: '0.5', filledOn: '2026-12-08' }

const fillsOf = (s: IbSetup, id: number) => s.req('GET', `/api/ib/runs/${id}/fills`)

describe('IB fills', () => {
  test('POST books a manual fill and answers 201 with its id', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const res = await s.req('POST', `/api/ib/runs/${id}/fills`, { ...BUY, orderKind: 'main' })
    expect(res.status).toBe(201)
    expect(res.body).toEqual({ id: s.f.ib.fills[0]!.id })
    expect(s.f.ib.fills[0]).toMatchObject({ runId: id, side: 'buy', shares: 3, price: 1_100_000n, fee: 50, filledOn: '2026-12-08', source: 'manual', orderKind: 'main', orderPrice: null })
  })

  test('GET lists the fills newest first with the wire shape', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 5, 1_000_000n, '2026-12-02', 7)
    await s.req('POST', `/api/ib/runs/${id}/fills`, { ...BUY, orderKind: 'ladder' })
    const res = await fillsOf(s, id)
    expect(res.status).toBe(200)
    expect(res.body.map((f: any) => f.filledOn)).toEqual(['2026-12-08', '2026-12-02'])
    expect(res.body[0]).toEqual({
      id: s.f.ib.fills[1]!.id, side: 'buy', shares: 3, price: '1100000', fee: 50, filledOn: '2026-12-08', source: 'manual', orderKind: 'ladder',
      orderPrice: null, dayPart: 'close', createdAt: s.f.ib.fills[1]!.createdAt, cycleSeq: 1,
    })
    expect(res.body[1]).toMatchObject({ price: '1000000', fee: 7, orderKind: null, cycleSeq: 1 })
  })

  test('GET shows a fill booked from an assumption with its source and its order price as a string', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-01')
    await s.f.repos.ibFillRepo.insert({ runId: id, side: 'buy', shares: 5, price: 1_000_000n, fee: 7, filledOn: '2026-12-02', source: 'assumed', orderKind: 'main', orderPrice: 1_012_500n })
    const res = await fillsOf(s, id)
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(res.body[0]).toMatchObject({ source: 'assumed', orderKind: 'main', orderPrice: '1012500', price: '1000000' })
  })

  test('an orderKind round-trips for every kind, and absent or null stores null', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const kinds = ['main', 'average', 'ladder', 'quarter', 'take-profit', 'reverse-sell', 'reverse-buy']
    for (const kind of kinds) expect((await s.req('POST', `/api/ib/runs/${id}/fills`, { ...BUY, shares: 1, price: '1', fee: '0', orderKind: kind })).status).toBe(201)
    await s.req('POST', `/api/ib/runs/${id}/fills`, { ...BUY, shares: 1, price: '1', fee: '0', orderKind: null })
    await s.req('POST', `/api/ib/runs/${id}/fills`, { ...BUY, shares: 1, price: '1', fee: '0' })
    expect((await fillsOf(s, id)).body.map((f: any) => f.orderKind).reverse()).toEqual([...kinds, null, null])
  })

  test('an absent fee is computed from the fee rate of the current cycle', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const { fee: _fee, ...noFee } = BUY
    await s.req('POST', `/api/ib/runs/${id}/fills`, noFee)
    expect(s.f.ib.fills[0]!.fee).toBe(23)
    s.f.ib.cycles[0]!.costPpm = 10_000
    await s.req('POST', `/api/ib/runs/${id}/fills`, noFee)
    expect(s.f.ib.fills[1]!.fee).toBe(330)
    expect(s.f.ib.runs[0]!.costPpm).toBe(700)
    expect((await s.req('POST', `/api/ib/runs/${id}/fills`, { ...BUY, fee: null })).status).toBe(201)
    expect(s.f.ib.fills[2]!.fee).toBe(330)
  })

  test('PUT replaces the fill and answers 204', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const fillId = (await s.req('POST', `/api/ib/runs/${id}/fills`, BUY)).body.id
    const res = await s.req('PUT', `/api/ib/runs/${id}/fills/${fillId}`, { side: 'buy', shares: 4, price: '109.5', fee: '1', filledOn: '2026-12-08', orderKind: 'average' })
    expect(res).toEqual({ status: 204, body: null })
    expect(s.f.ib.fills).toHaveLength(1)
    expect(s.f.ib.fills[0]).toMatchObject({ id: fillId, shares: 4, price: 1_095_000n, fee: 100, orderKind: 'average', source: 'manual' })
  })

  test('PUT without a fee uses the fee rate of the cycle the fill is in', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const fillId = (await s.req('POST', `/api/ib/runs/${id}/fills`, BUY)).body.id
    s.f.ib.cycles[0]!.costPpm = 10_000
    await s.req('PUT', `/api/ib/runs/${id}/fills/${fillId}`, { side: 'buy', shares: 3, price: '110', filledOn: '2026-12-08' })
    expect(s.f.ib.fills[0]!.fee).toBe(330)
  })

  test('DELETE removes the fill and answers 204', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const fillId = (await s.req('POST', `/api/ib/runs/${id}/fills`, BUY)).body.id
    expect(await s.req('DELETE', `/api/ib/runs/${id}/fills/${fillId}`)).toEqual({ status: 204, body: null })
    expect(s.f.ib.fills).toHaveLength(0)
  })

  const bad: [string, Record<string, unknown>][] = [
    ['invalid-side', { side: 'hold' }], ['invalid-side', { side: undefined }],
    ['invalid-shares', { shares: 0 }], ['invalid-shares', { shares: -1 }], ['invalid-shares', { shares: 1.5 }], ['invalid-shares', { shares: '3' }],
    ['invalid-shares', { shares: 2_147_483_648 }], ['invalid-shares', { shares: undefined }],
    ['invalid-price', { price: '0' }], ['invalid-price', { price: '-1' }], ['invalid-price', { price: 110 }], ['invalid-price', { price: 'abc' }],
    ['invalid-price', { price: '1.00001' }], ['invalid-price', { price: undefined }], ['invalid-price', { price: '900719925474.0992' }],
    ['invalid-fee', { fee: '-0.01' }], ['invalid-fee', { fee: 'abc' }], ['invalid-fee', { fee: 5 }], ['invalid-fee', { fee: '1.00001' }],
    ['invalid-fee', { fee: '30000000' }],
    ['invalid-date', { filledOn: '2026-02-30' }], ['invalid-date', { filledOn: '12/08/2026' }], ['invalid-date', { filledOn: undefined }],
    ['invalid-date', { filledOn: 20261208 }], ['invalid-date', { filledOn: '1969-12-31' }],
    ['invalid-order-kind', { orderKind: 'bogus' }], ['invalid-order-kind', { orderKind: 5 }], ['invalid-order-kind', { orderKind: '' }],
    ['fill-date-in-future', { filledOn: '2026-12-09' }],
    ['ib-before-start', { filledOn: '2026-12-07' }],
  ]
  for (const [error, patch] of bad) {
    test(`${error} ${JSON.stringify(patch)} is refused on POST and PUT and changes nothing`, async () => {
      const s = await ibSetup(TUE_AM)
      const id = await newIbRun(s)
      const fillId = (await s.req('POST', `/api/ib/runs/${id}/fills`, BUY)).body.id
      const before = structuredClone(s.f.ib.fills)
      const body = { ...BUY, ...patch }
      expect(await s.req('POST', `/api/ib/runs/${id}/fills`, body)).toEqual({ status: 422, body: { error } })
      expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${fillId}`, body)).toEqual({ status: 422, body: { error } })
      expect(s.f.ib.fills).toEqual(before)
    })
  }

  test('the limits are accepted', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const res = await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '0.0001', fee: '0', filledOn: '2026-12-08' })
    expect(res.status).toBe(201)
    expect(s.f.ib.fills[0]).toMatchObject({ price: 1n, fee: 0 })
  })

  describe('the books', () => {
    async function held() {
      const s = await ibSetup(TUE_AM)
      const id = await newIbRun(s)
      startCycleOn(s, id, '2026-12-01')
      const buy = await seedIbFill(s, id, 'buy', 5, 1_000_000n, '2026-12-02')
      await seedIbFill(s, id, 'sell', 2, 1_100_000n, '2026-12-03')
      return { s, id, buy, before: structuredClone(s.f.ib.fills) }
    }
    const sell = (shares: number, filledOn = '2026-12-04') => ({ side: 'sell', shares, price: '110', fee: '0', filledOn })

    test('a sell above the holding answers ib-negative-shares and changes nothing', async () => {
      const { s, id, before } = await held()
      expect(await s.req('POST', `/api/ib/runs/${id}/fills`, sell(4))).toEqual({ status: 422, body: { error: 'ib-negative-shares' } })
      expect(s.f.ib.fills).toEqual(before)
      expect((await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...sell(3), ...a }))).status).toBe(201)
    })

    test('editing a sell above the holding is refused too', async () => {
      const { s, id, before } = await held()
      const sellId = s.f.ib.fills[1]!.id
      expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sellId}`, sell(6, '2026-12-03'))).toEqual({ status: 422, body: { error: 'ib-negative-shares' } })
      expect(s.f.ib.fills).toEqual(before)
    })

    test('deleting a buy an earlier sell depends on answers ib-negative-shares and changes nothing', async () => {
      const { s, id, buy, before } = await held()
      expect(await s.req('DELETE', `/api/ib/runs/${id}/fills/${buy}`)).toEqual({ status: 422, body: { error: 'ib-negative-shares' } })
      expect(s.f.ib.fills).toEqual(before)
    })

    test('a buy costing more than the cash answers ib-negative-cash and changes nothing', async () => {
      const { s, id, before } = await held()
      const res = await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'buy', shares: 100, price: '100', fee: '0', filledOn: '2026-12-04' })
      expect(res).toEqual({ status: 422, body: { error: 'ib-negative-cash' } })
      expect(s.f.ib.fills).toEqual(before)
    })

    test('a book too large for the safe integer range answers ib-too-large and changes nothing', async () => {
      const { s, id } = await held()
      await seedIbFill(s, id, 'buy', 200, 10_000n, '2026-12-03')
      const before = structuredClone(s.f.ib.fills)
      const res = await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'sell', shares: 200, price: '900719925474.0991', fee: '0', filledOn: '2026-12-04' })
      expect(res).toEqual({ status: 422, body: { error: 'ib-too-large' } })
      expect(s.f.ib.fills).toEqual(before)
    })
  })

  describe('404', () => {
    test('another run, an unknown fill, a malformed id and a run that does not exist', async () => {
      const s = await ibSetup(TUE_AM)
      const a = await newIbRun(s)
      const b = await newIbRun(s, { name: 'other' })
      const fillId = (await s.req('POST', `/api/ib/runs/${a}/fills`, BUY)).body.id
      const before = structuredClone(s.f.ib.fills)
      const notFound = { status: 404, body: { error: 'not found' } }
      expect(await s.req('PUT', `/api/ib/runs/${b}/fills/${fillId}`, BUY)).toEqual(notFound)
      expect(await s.req('DELETE', `/api/ib/runs/${b}/fills/${fillId}`)).toEqual(notFound)
      expect(await s.req('PUT', `/api/ib/runs/${a}/fills/9999`, BUY)).toEqual(notFound)
      expect(await s.req('DELETE', `/api/ib/runs/${a}/fills/9999`)).toEqual(notFound)
      expect(await s.req('DELETE', `/api/ib/runs/${a}/fills/x`)).toEqual(notFound)
      expect(await s.req('GET', '/api/ib/runs/999999/fills')).toEqual(notFound)
      expect(await s.req('POST', '/api/ib/runs/999999/fills', BUY)).toEqual(notFound)
      expect(await s.req('PUT', `/api/ib/runs/999999/fills/${fillId}`, BUY)).toEqual(notFound)
      expect(await s.req('DELETE', `/api/ib/runs/999999/fills/${fillId}`)).toEqual(notFound)
      expect(s.f.ib.fills).toEqual(before)
    })
    test('an unknown fill answers 404 before the body is read', async () => {
      const s = await ibSetup(TUE_AM)
      const a = await newIbRun(s)
      expect((await s.req('PUT', `/api/ib/runs/${a}/fills/9999`, { side: 'x' })).status).toBe(404)
    })
  })
})
