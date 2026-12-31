import { describe, expect, it } from 'bun:test'
import type { IbOrderDto } from '../src/domain/ib/order-wire'
import { A_TICKER, order } from './ib-assumed-fixture'
import { assumedHttp, fillBody } from './ib-assumed-http-fixture'
import { priceAtLastClose } from './ib-day-fixture'
import { candlesKit } from './ib-candles-fixture'

/** Wednesday 2026-12-09, 10:35 New York. */
const WED_1035 = '2026-12-09T15:35:00Z'
const WED = '2026-12-09'
const TUE = '2026-12-08'

/** 100 shares held, the plan's orders sent at 04:30 and a regular candle of 10:00 that reached the take-profit: the day's sale is assumed. */
async function wednesday() {
  const s = await assumedHttp(WED_1035)
  priceAtLastClose(s.f)
  const k = candlesKit(s.f, s.runId, A_TICKER)
  await s.hold(100)
  await s.close(TUE, 310_000n, 318_000n)
  const detail = async () => (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
  const planned: IbOrderDto[] = (await detail()).plan.orders
  const tp = planned.find((o) => o.kind === 'take-profit')!
  await k.sentAt(WED, '04:30', planned.map((o) => order(o.side, o.type as 'loc', o.kind as 'main', o.price === null ? null : BigInt(o.price), o.shares, o.remarks as [])))
  k.candle(WED, '10:00', 'regular', BigInt(tp.price!) + 1_000n)
  return { ...s, detail, tp }
}

describe('a typed fill that makes an early take-profit stop counting', () => {
  it('a typed sell dated before the early day that makes its sale a misfit: 409 { error: "ib-early-sale-lost", dates: [day] }, nothing written; with acceptEarlyLoss 201', async () => {
    const s = await wednesday()
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'assumed' }])
    const sell = fillBody('sell', 100 - s.tp.shares + 1, '32', TUE, 'quarter')
    const before = s.stored()
    expect(await s.addFill(sell)).toEqual({ status: 409, body: { error: 'ib-early-sale-lost', dates: [WED] } })
    expect(s.stored()).toEqual(before)
    // An edit that brings the sale back is not refused; one that loses it again is.
    const { id } = (await s.addFill({ ...sell, acceptEarlyLoss: true })).body
    expect(id).toBeGreaterThan(0)
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'misfit' }])
    expect((await s.editFill(id, fillBody('sell', 1, '32', TUE, 'quarter'))).status).toBe(204)
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'assumed' }])
    const again = await s.editFill(id, sell)
    expect(again).toEqual({ status: 409, body: { error: 'ib-early-sale-lost', dates: [WED] } })
    expect((await s.editFill(id, { ...sell, acceptEarlyLoss: true })).status).toBe(204)
  })

  it('a delete that makes a sale a misfit is refused, and goes through with acceptEarlyLoss', async () => {
    const s = await wednesday()
    // A buy of 10 typed for Tuesday leaves exactly the sale's shares; deleting it leaves 10 fewer.
    const { id: buyId } = (await s.addFill(fillBody('buy', 10, '31', TUE, 'main'))).body
    expect((await s.addFill(fillBody('sell', 100 - s.tp.shares + 10, '32', TUE, 'quarter'))).status).toBe(201)
    const before = s.stored()
    expect(await s.deleteFill(buyId)).toEqual({ status: 409, body: { error: 'ib-early-sale-lost', dates: [WED] } })
    expect(s.stored()).toEqual(before)
    expect((await s.req('DELETE', `/api/ib/runs/${s.runId}/fills/${buyId}`, { acceptEarlyLoss: true })).status).toBe(204)
  })

  it('a write dated the early day itself settles it and is not refused', async () => {
    const s = await wednesday()
    const res = await s.addFill(fillBody('sell', 100 - s.tp.shares + 1, '32', WED, 'quarter'))
    expect(res.status).toBe(201)
    expect((await s.detail()).plan.early).toEqual([])
  })

  it('a write that both ends the cycle and loses an early sale answers ib-cycle-ends first, then ib-early-sale-lost, then 201 with both flags', async () => {
    const s = await wednesday()
    const sellOut = fillBody('sell', 100, '32', TUE, 'quarter')
    const before = s.stored()
    const asked = await s.addFill(sellOut)
    expect(asked.body.error).toBe('ib-cycle-ends')
    expect(await s.addFill({ ...sellOut, acceptCycleEnd: asked.body.token })).toEqual({ status: 409, body: { error: 'ib-early-sale-lost', dates: [WED] } })
    expect(s.stored()).toEqual(before)
    expect((await s.addFill({ ...sellOut, acceptCycleEnd: asked.body.token, acceptEarlyLoss: true })).status).toBe(201)
    // The sale of 100 closes cycle 1 on the morning of the early day, so the early sale of that day is no sale of cycle 2: nothing of it is booked.
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(s.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true, cycleId: s.f.ib.cycles[0]!.id, fillIds: [] })])
    expect(s.f.ib.fills.map((f) => [f.source, f.filledOn, f.side, f.shares])).toEqual([['manual', '2026-12-01', 'buy', 100], ['manual', TUE, 'sell', 100]])
    expect((await s.detail()).plan.early).toEqual([])
  })
})
