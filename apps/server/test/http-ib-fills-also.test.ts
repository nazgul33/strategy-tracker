import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { assumedHttp, fillBody, type AssumedHttp } from './ib-assumed-http-fixture'
import { endsBody } from './ib-accept-end'

const SALE_PRICE = 362_000n
const sale = (shares: number, extra: object = {}) => ({ ...fillBody('sell', shares, '36.2', A_DAY, 'take-profit'), ...extra })
const buy = (shares: number, extra: object = {}) => ({ side: 'buy', shares, price: '31', fee: '0', orderKind: 'main', ...extra })
const rowsOf = (s: AssumedHttp) => s.f.ib.fills.map((f) => [f.side, f.shares, f.filledOn, f.dayPart, f.source])

/** 100 shares held from the run's first day, the close of `A_DAY` stored (a take-profit sale of that day can end the cycle). */
async function holding() {
  const s = await assumedHttp()
  await s.hold(100)
  await s.close(A_DAY, SALE_PRICE)
  return s
}

describe('POST /api/ib/runs/:id/fills with alsoFills: the day\'s other fills booked with the sale', () => {
  it('a sale that sells out, typed with the buy that came before it that day, books both and ends the cycle once', async () => {
    const s = await holding()
    const body = { ...sale(105, { afterClose: true }), alsoFills: [buy(5)] }
    expect(await s.addFill(sale(105, { afterClose: true }))).toEqual({ status: 422, body: { error: 'ib-negative-shares' } })
    const before = s.stored()
    const asked = await s.addFill(body)
    expect(asked).toEqual({ status: 409, body: endsBody(A_NEXT, 1, []) })
    expect(s.stored()).toEqual(before)
    const done = await s.addFill({ ...body, acceptCycleEnd: asked.body.token })
    expect(done).toEqual({ status: 201, body: { id: expect.any(Number), alsoIds: [expect.any(Number)], endedCycle: true } })
    expect(rowsOf(s)).toEqual([['buy', 100, '2026-12-01', 'close', 'manual'], ['sell', 105, A_DAY, 'after-close', 'manual'], ['buy', 5, A_DAY, 'close', 'manual']])
    expect(s.f.ib.fills.map((f) => f.id)).toEqual([expect.any(Number), done.body.id, done.body.alsoIds[0]])
    expect(s.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true })])
    expect(s.f.ib.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, '2026-12-01'], [2, A_NEXT]])
    const fills = (await s.req('GET', `/api/ib/runs/${s.runId}/fills`)).body
    expect(fills.map((f: any) => [f.side, f.shares, f.cycleSeq])).toEqual([['buy', 5, 1], ['sell', 105, 1], ['buy', 100, 1]])
  })

  it('a buy at the close after a before-close sell-out keeps shares: sent with the sale-alone token, no end, both fills booked, endedCycle false', async () => {
    const s = await holding()
    const asked = await s.addFill(sale(100))
    expect(asked.status).toBe(409)
    const done = await s.addFill({ ...sale(100), alsoFills: [buy(5)], acceptCycleEnd: asked.body.token })
    expect(done).toEqual({ status: 201, body: { id: expect.any(Number), alsoIds: [expect.any(Number)], endedCycle: false } })
    expect(rowsOf(s)).toEqual([['buy', 100, '2026-12-01', 'close', 'manual'], ['sell', 100, A_DAY, 'before-close', 'manual'], ['buy', 5, A_DAY, 'close', 'manual']])
    expect(s.f.ib.settles).toEqual([])
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.books()).shares).toBe(5)
    const plain = await holding()
    expect((await plain.addFill({ ...sale(100), alsoFills: [buy(5)] })).body.endedCycle).toBe(false)
  })

  it('without alsoFills the accepted end locks the day: the same buy typed after it is ib-cycle-closed', async () => {
    const s = await holding()
    const asked = await s.addFill(sale(100))
    expect((await s.addFill({ ...sale(100), acceptCycleEnd: asked.body.token })).status).toBe(201)
    expect(await s.addFill({ ...buy(5), filledOn: A_DAY })).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
  })

  it('every fill goes in the order given: the ids rise with the list', async () => {
    const s = await holding()
    const done = await s.addFill({ ...sale(40), alsoFills: [buy(1), buy(2, { price: '30' })] })
    expect(done.status).toBe(201)
    expect(done.body.alsoIds).toHaveLength(2)
    expect([done.body.id, ...done.body.alsoIds]).toEqual([...[done.body.id, ...done.body.alsoIds]].sort((a, b) => a - b))
    expect(s.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => [f.side, f.shares])).toEqual([['sell', 40], ['buy', 1], ['buy', 2]])
  })

  it('a stale token answers the question again and writes nothing', async () => {
    const s = await holding()
    const before = s.stored()
    const res = await s.addFill({ ...sale(105, { afterClose: true }), alsoFills: [buy(5)], acceptCycleEnd: '0123456789ab' })
    expect(res).toEqual({ status: 409, body: endsBody(A_NEXT, 1, []) })
    expect(s.stored()).toEqual(before)
  })

  describe('a refused request writes nothing', () => {
    const refusals: [string, object, { status: number; body: unknown }][] = [
      ['an also fill with no shares', { alsoFills: [buy(0)] }, { status: 422, body: { error: 'invalid-shares' } }],
      ['an also fill with a bad price', { alsoFills: [buy(1, { price: 'x' })] }, { status: 422, body: { error: 'invalid-price' } }],
      ['an also fill of another day', { alsoFills: [buy(1, { filledOn: '2026-12-04' })] }, { status: 422, body: { error: 'invalid-date' } }],
      ['alsoFills that is no array', { alsoFills: 'buy' }, { status: 422, body: { error: 'invalid-body' } }],
      ['an also fill that is no object', { alsoFills: [7] }, { status: 422, body: { error: 'invalid-body' } }],
      ['more than 20 also fills', { alsoFills: Array.from({ length: 21 }, () => buy(1)) }, { status: 422, body: { error: 'invalid-body' } }],
      ['an also fill that sells shares the run does not have', { alsoFills: [fillBody('sell', 90, '36', A_DAY, 'quarter')] }, { status: 422, body: { error: 'ib-negative-shares' } }],
      ['alsoFills with rebookLater', { alsoFills: [buy(1)], rebookLater: true }, { status: 400, body: { error: 'ib-also-with-rebook' } }],
    ]
    for (const [name, extra, answer] of refusals) {
      it(name, async () => {
        const s = await holding()
        const before = s.stored()
        expect(await s.addFill({ ...sale(20), ...extra })).toEqual(answer)
        expect(s.stored()).toEqual(before)
      })
    }

    it('a refused end (blocked) writes nothing', async () => {
      const s = await assumedHttp()
      await s.hold(100)
      const before = s.stored()
      const res = await s.addFill({ ...sale(99), alsoFills: [{ ...sale(1), filledOn: undefined }] })
      expect(res).toMatchObject({ status: 422, body: { error: 'ib-cycle-end-blocked', days: [{ date: A_DAY, why: 'sale-before-close' }] } })
      expect(s.stored()).toEqual(before)
    })
  })

  describe('the fills are booked on the main fill\'s day: the set may end the cycle only on the morning after it', () => {
    const FRI_4 = '2026-12-04'
    /** 100 held, 90 sold on 12-07 (closed): a sell dated 12-04 makes that stored sale the sell-out, ending the cycle on 12-08, not on 12-07. */
    async function backDated() {
      const s = await assumedHttp()
      await s.hold(100)
      await s.fill('sell', 90, 362_000n, A_DAY, 'quarter')
      await s.close(A_DAY, SALE_PRICE)
      return s
    }
    const back = (extra: object = {}) => ({ ...fillBody('sell', 10, '36.2', FRI_4, 'quarter'), ...extra })

    it('the add alone asks for the end on 12-08', async () => {
      const s = await backDated()
      expect(await s.addFill(back())).toEqual({ status: 409, body: endsBody(A_NEXT, 1, []) })
    })

    it('a set that ends the cycle on another morning than the next day after the main fill is refused, with or without the token, and writes nothing', async () => {
      const s = await backDated()
      const token = (await s.addFill(back())).body.token
      const before = s.stored()
      const others = [buy(5), { side: 'sell', shares: 5, price: '36', fee: '0', orderKind: 'quarter' }]
      for (const accept of [{}, { acceptCycleEnd: token }]) {
        expect(await s.addFill({ ...back(accept), alsoFills: others })).toEqual({ status: 422, body: { error: 'ib-also-end-elsewhere' } })
      }
      expect(s.stored()).toEqual(before)
    })

    it('a set that ends no cycle is accepted, and its fills are dated the main fill\'s day', async () => {
      const s = await backDated()
      const done = await s.addFill({ ...back(), alsoFills: [buy(5)] })
      expect(done).toEqual({ status: 201, body: { id: expect.any(Number), alsoIds: [expect.any(Number)], endedCycle: false } })
      expect(s.f.ib.fills.filter((f) => f.filledOn === FRI_4).map((f) => [f.side, f.shares])).toEqual([['sell', 10], ['buy', 5]])
    })
  })

  it('an empty alsoFills is the plain write: the answer has no alsoIds', async () => {
    const s = await holding()
    expect(await s.addFill({ ...sale(20), alsoFills: [] })).toEqual({ status: 201, body: { id: expect.any(Number) } })
  })
})
