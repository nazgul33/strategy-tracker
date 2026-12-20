import { describe, expect, test } from 'bun:test'
import { endsBody } from './ib-accept-end'
import { A_DAY, A_NEXT, order } from './ib-assumed-fixture'
import { FRI, fillBody } from './ib-assumed-http-fixture'
import { BOOK, sellOut, twoBuyDays, type TwoBuyDays } from './ib-one-step-fixture'
import { press } from './ib-press-http-fixture'

const WED = '2026-12-09'
const ENDS = { status: 409, body: endsBody(WED, 1, BOOK) }
const BOOKED = [[FRI, 'assumed'], [A_DAY, 'assumed']]

/** 12-08 sent a sell of 10 and its close is stored: a day for "Edit and book". At 32.00 the sell is not reached (nothing is assumed filled), at 33.50 it is. */
async function withSentSell(s: TwoBuyDays, close = 320_000n) {
  await s.sent(A_NEXT, [order('sell', 'loc', 'quarter', 331_000n, 10)])
  await s.close(A_NEXT, close)
}

describe('the one-step sell-out on every path that books a fill', () => {
  test('a press of a capture row, an edit and "Edit and book" each ask once and book the days with the token', async () => {
    // A press of a capture row.
    const c = press(await twoBuyDays())
    await withSentSell(c)
    const pid = await c.pending({ side: 'sell', shares: 10, price: 340_000n, orderPrice: 331_000n, filledOn: A_NEXT })
    const before = c.stored()
    const asked = await c.bookRow(pid)
    expect(asked.status).toBe(200)
    expect(asked.body.ask).toMatchObject({ kind: 'cycle-end' })
    expect(c.stored()).toEqual(before)
    expect((await c.f.repos.ibPendingRepo.get(c.runId, pid))!.status).toBe('pending')
    expect((await c.bookRow(pid, { acceptCycleEnd: asked.body.ask.token })).body.days[0]).toMatchObject({ status: 'done', booked: 1 })
    expect(c.marks()).toEqual(BOOKED)
    expect(c.f.ib.fills.filter((f) => f.source === 'assumed').map((f) => f.shares)).toEqual([2, 3])
    expect(c.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true })])
    expect(c.f.ib.cycles).toHaveLength(2)

    // An edit that turns a sell the booked shares carry into the sell-out.
    const e = await twoBuyDays()
    const sellId = (await e.addFill(fillBody('sell', 3, '34', A_NEXT, 'quarter'))).body.id
    const editBefore = e.stored()
    const editAsked = await e.editFill(sellId, sellOut())
    expect(editAsked).toEqual(ENDS)
    expect(e.stored()).toEqual(editBefore)
    expect((await e.editFill(sellId, sellOut({ acceptCycleEnd: editAsked.body.token }))).status).toBe(204)
    expect(e.marks()).toEqual(BOOKED)
    expect(e.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true })])
    expect(e.f.ib.cycles).toHaveLength(2)

    // "Edit and book" of 12-08.
    const h = await twoBuyDays()
    await withSentSell(h)
    const fills = [{ ...sellOut(), orderKind: 'quarter' }]
    const handBefore = h.stored()
    const handAsked = await h.settleByHand(A_NEXT, fills)
    expect(handAsked).toEqual(ENDS)
    expect(h.stored()).toEqual(handBefore)
    const booked = await h.settleByHand(A_NEXT, fills, { acceptCycleEnd: handAsked.body.token })
    expect(booked.status).toBe(201)
    expect(booked.body.ids).toHaveLength(1)
    expect(h.marks()).toEqual([[A_NEXT, 'manual'], ...BOOKED])
    expect(h.f.ib.fills.map((f) => [f.filledOn, f.source, f.shares])).toEqual([
      ['2026-12-01', 'manual', 5], [FRI, 'assumed', 2], [A_DAY, 'assumed', 3], [A_NEXT, 'manual', 10],
    ])
    expect(h.f.ib.settles).toEqual([expect.objectContaining({ how: 'manual', endedCycle: true })])
    expect(h.f.ib.cycles).toHaveLength(2)
  })

  test('the press over a day whose pre day has a waiting row refuses the end ib-cycle-end-blocked and books nothing of it', async () => {
    const s = press(await twoBuyDays())
    await withSentSell(s, 335_000n)
    // Friday's row is marked as a possible duplicate: the owner does not tick it, so Friday cannot be booked as assumed under it.
    await s.pending({ shares: 2, price: 310_000n, orderPrice: 314_000n, filledOn: FRI, dupPrice: 310_000n }, false)
    const sell = await s.pending({ side: 'sell', shares: 10, price: 340_000n, orderPrice: 331_000n, filledOn: A_NEXT }, false)
    const before = s.stored()
    const res = await s.post({ [A_NEXT]: { take: [`L${sell}`] } }, { day: A_NEXT, acceptCycleEnd: true })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      ask: null, days: [{ day: A_NEXT, status: 'refused', error: 'ib-cycle-end-blocked', refused: [{ key: `L${sell}`, error: 'ib-cycle-end-blocked', days: [{ date: FRI, why: 'rows-waiting' }] }] }],
    })
    expect(s.stored()).toEqual(before)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, sell))!.status).toBe('pending')
  })
})
