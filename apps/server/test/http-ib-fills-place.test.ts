import { describe, expect, it } from 'bun:test'
import { A_DAY } from './ib-assumed-fixture'
import { assumedHttp, fillBody, type AssumedHttp } from './ib-assumed-http-fixture'

const partOf = (s: AssumedHttp, id: number) => s.f.ib.fills.find((f) => f.id === id)!.dayPart
const TP = (extra: object = {}) => ({ ...fillBody('sell', 10, '36.2', A_DAY, 'take-profit'), ...extra })

/** 100 shares held from the run's first day, so a sell is possible. */
async function holding(takeProfitType: 'normal' | 'loc' = 'normal') {
  const s = await assumedHttp()
  await s.hold(100)
  s.f.ib.runs.find((r) => r.id === s.runId)!.takeProfitType = takeProfitType
  return s
}

describe('IB fills: the place a typed fill gets', () => {
  it('a take-profit fill on a normal run is before the close, after it with the box', async () => {
    const s = await holding()
    const early = await s.addFill(TP())
    const late = await s.addFill(TP({ afterClose: true }))
    expect([early.status, late.status]).toEqual([201, 201])
    expect([partOf(s, early.body.id), partOf(s, late.body.id)]).toEqual(['before-close', 'after-close'])
  })

  it('a take-profit fill on a LOC run is at the close, box or not; any other kind is at the close', async () => {
    const s = await holding('loc')
    const ids = [
      (await s.addFill(TP())).body.id, (await s.addFill(TP({ afterClose: true }))).body.id,
      (await s.addFill(fillBody('sell', 1, '36', A_DAY, 'quarter'))).body.id, (await s.addFill(fillBody('buy', 1, '31', A_DAY, 'main'))).body.id,
    ]
    expect(ids.map((id) => partOf(s, id))).toEqual(['close', 'close', 'close', 'close'])
    const normal = await holding()
    const main = await normal.addFill({ ...fillBody('buy', 1, '31', A_DAY, 'main'), afterClose: true })
    expect(partOf(normal, main.body.id)).toBe('close')
  })

  it('the wire shape answers dayPart', async () => {
    const s = await holding()
    await s.addFill(TP())
    const list = await s.req('GET', `/api/ib/runs/${s.runId}/fills`)
    expect(list.body.map((f: { orderKind: string | null; dayPart: string }) => [f.orderKind, f.dayPart])).toEqual([['take-profit', 'before-close'], [null, 'close']])
  })

  it('an edit keeps the stored place unless the box is in the body or the kind moves to or from take-profit', async () => {
    const s = await holding()
    const id = (await s.addFill(TP())).body.id as number
    expect((await s.editFill(id, TP({ fee: '1' }))).status).toBe(204)
    expect(partOf(s, id)).toBe('before-close')
    expect(s.f.ib.fills.find((f) => f.id === id)!.fee).toBe(100)
    await s.editFill(id, TP({ afterClose: true }))
    expect(partOf(s, id)).toBe('after-close')
    await s.editFill(id, TP({ price: '36.3' }))
    expect(partOf(s, id)).toBe('after-close')
    await s.editFill(id, TP({ afterClose: false }))
    expect(partOf(s, id)).toBe('before-close')
    await s.editFill(id, fillBody('sell', 10, '36.2', A_DAY, 'quarter'))
    expect(partOf(s, id)).toBe('close')
    await s.editFill(id, fillBody('sell', 10, '36.2', A_DAY, 'take-profit'))
    expect(partOf(s, id)).toBe('before-close')
    await s.editFill(id, { ...fillBody('sell', 10, '36.2', A_DAY, 'take-profit'), afterClose: true })
    await s.editFill(id, fillBody('sell', 10, '36.2', A_DAY, 'quarter'))
    expect(partOf(s, id)).toBe('close')
  })

  it('an edit from quarter to take-profit is before the close, after it with the box', async () => {
    const s = await holding()
    const a = (await s.addFill(fillBody('sell', 10, '36.2', A_DAY, 'quarter'))).body.id as number
    const b = (await s.addFill(fillBody('sell', 10, '36.2', A_DAY, 'quarter'))).body.id as number
    expect(partOf(s, a)).toBe('close')
    await s.editFill(a, TP())
    await s.editFill(b, TP({ afterClose: true }))
    expect([partOf(s, a), partOf(s, b)]).toEqual(['before-close', 'after-close'])
  })

  it('refuses an afterClose that is not a boolean', async () => {
    const s = await holding()
    expect(await s.addFill(TP({ afterClose: 'yes' }))).toEqual({ status: 422, body: { error: 'invalid-body' } })
  })

  it('a take-profit fill typed after the close fills of its day were booked counts before them', async () => {
    const typedLate = await holding()
    await typedLate.addFill(fillBody('buy', 12, '31.02', A_DAY, 'main'))
    await typedLate.addFill(fillBody('sell', 75, '36.2', A_DAY, 'take-profit'))
    const inOrder = await holding()
    await inOrder.addFill(fillBody('sell', 75, '36.2', A_DAY, 'take-profit'))
    await inOrder.addFill(fillBody('buy', 12, '31.02', A_DAY, 'main'))
    // The sell first: 25 shares at 31.50, then 12 at 31.02: (25 x 31.50 + 12 x 31.02) / 37.
    const sellThenBuy = { shares: 37, avg: '313443' }
    expect(await typedLate.books()).toMatchObject(sellThenBuy)
    expect(await inOrder.books()).toMatchObject(sellThenBuy)
    expect(await typedLate.books()).toEqual(await inOrder.books())
    // Booked after the close, the same sell comes last: 112 shares at 31.4486, the sell leaves the average.
    const afterClose = await holding()
    await afterClose.addFill(fillBody('buy', 12, '31.02', A_DAY, 'main'))
    await afterClose.addFill({ ...fillBody('sell', 75, '36.2', A_DAY, 'take-profit'), afterClose: true })
    expect(await afterClose.books()).toMatchObject({ shares: 37, avg: '314486' })
  })

  it('a take-profit fill booked before the place existed stays at the close when its fee is edited, and moves when the owner touches the box', async () => {
    const s = await holding()
    await s.fill('buy', 12, 310_200n, A_DAY, 'main')
    // Stored as every fill was before the column: no place given, so it reads `close`; its id is above the buy's.
    const id = await s.f.repos.ibFillRepo.insert({ runId: s.runId, side: 'sell', shares: 75, price: 362_000n, fee: 0, filledOn: A_DAY, source: 'manual', orderKind: 'take-profit', orderPrice: null })
    expect(partOf(s, id)).toBe('close')
    // Buy first, sell after: 112 shares at 31.4486.
    const before = await s.books()
    expect(before).toMatchObject({ shares: 37, avg: '314486' })
    // Without `afterClose` in the body the stored place stays: placeOfFill alone would give `before-close` for a take-profit of a normal run.
    expect((await s.editFill(id, { ...TP({ shares: 75, price: '36.2' }), fee: '1' })).status).toBe(204)
    expect(partOf(s, id)).toBe('close')
    expect(s.f.ib.fills.find((f) => f.id === id)!.fee).toBe(100)
    expect(await s.books()).toMatchObject({ shares: 37, avg: '314486' })
    expect((await s.books()).avg).toBe(before.avg)
    // With the box in the body (false is a touch too) the place is worked out again: before the close, so the sell is counted before the buy.
    expect((await s.editFill(id, { ...TP({ shares: 75, price: '36.2' }), afterClose: false })).status).toBe(204)
    expect(partOf(s, id)).toBe('before-close')
    expect(await s.books()).toMatchObject({ shares: 37, avg: '313443' })
  })
})
