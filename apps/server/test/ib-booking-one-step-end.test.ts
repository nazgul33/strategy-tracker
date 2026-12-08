import { describe, expect, spyOn, test } from 'bun:test'
import { endsBody } from './ib-accept-end'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { FRI, SETTLE_FIRST, assumedHttp, fillBody } from './ib-assumed-http-fixture'
import { BOOK, sellOut, twoBuyDays } from './ib-one-step-fixture'

const WED = '2026-12-09'
const THU = '2026-12-03'
const blocked = (endsOn: string, days: unknown[]) => ({ status: 422, body: { error: 'ib-cycle-end-blocked', endsOn, seq: 1, days } })

describe('a typed sell-out that needs still-assumed buys (decision 1)', () => {
  test('a typed sell-out of 10 sh answers 409 with both days in book', async () => {
    const s = await twoBuyDays()
    const before = s.stored()
    expect(await s.addFill(sellOut())).toEqual({ status: 409, body: endsBody(WED, 1, BOOK) })
    expect(s.stored()).toEqual(before)
  })

  test('accepted with the token it books them with the sell-out in one store call: source assumed, assumed marks, one close record', async () => {
    const s = await twoBuyDays()
    const asked = await s.addFill(sellOut())
    const insert = spyOn(s.f.repos.ibFillRepo, 'insert')
    const res = await s.addFill(sellOut({ acceptCycleEnd: asked.body.token }))
    expect(res.status).toBe(201)
    expect(insert).toHaveBeenCalledTimes(1)
    expect(insert.mock.calls[0]![1]).toMatchObject({ days: [FRI, A_DAY] })
    const byDay = [...s.f.ib.fills].sort((a, b) => (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : 0))
    expect(byDay.map((f) => [f.filledOn, f.side, f.shares, f.source, f.orderKind])).toEqual([
      [A_START, 'buy', 5, 'manual', null],
      [FRI, 'buy', 2, 'assumed', 'main'],
      [A_DAY, 'buy', 3, 'assumed', 'main'],
      [A_NEXT, 'sell', 10, 'manual', 'quarter'],
    ])
    expect(s.marks()).toEqual([[FRI, 'assumed'], [A_DAY, 'assumed']])
    expect(s.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true, runId: s.runId })])
    expect(s.f.ib.cycles).toHaveLength(2)
  })

  test('a token of another end books nothing: the write answers the warning again', async () => {
    const s = await twoBuyDays()
    const before = s.stored()
    expect(await s.addFill(sellOut({ acceptCycleEnd: '000000000000' }))).toEqual({ status: 409, body: endsBody(WED, 1, BOOK) })
    expect(s.stored()).toEqual(before)
  })

  test('a flagged earlier day answers ib-cycle-end-blocked naming it flagged', async () => {
    const s = await twoBuyDays()
    await s.sent(THU, [order('buy', 'loc', 'main', 314_000n, 1)])
    expect(await s.flags()).toEqual([[THU, 'no-close'], [FRI, null], [A_DAY, null]])
    const before = s.stored()
    const refused = blocked(WED, [{ date: THU, why: 'flagged', flag: 'no-close' }])
    expect(await s.addFill(sellOut())).toEqual(refused)
    expect(await s.addFill(sellOut({ acceptCycleEnd: '000000000000' }))).toEqual(refused)
    expect(s.stored()).toEqual(before)
  })

  test('a pre day with a waiting screenshot row: ib-cycle-end-blocked rows-waiting; once the row is rejected the same write answers 409 with both days', async () => {
    const s = await twoBuyDays()
    const pid = await s.pending({ shares: 2, price: 310_000n, orderPrice: 314_000n, filledOn: FRI })
    const before = s.stored()
    const refused = blocked(WED, [{ date: FRI, why: 'rows-waiting' }])
    expect(await s.addFill(sellOut())).toEqual(refused)
    expect(await s.addFill(sellOut({ acceptCycleEnd: '000000000000' }))).toEqual(refused)
    expect(s.stored()).toEqual(before)
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/pending/${pid}/reject`)).status).toBe(204)
    expect(await s.addFill(sellOut())).toEqual({ status: 409, body: endsBody(WED, 1, BOOK) })
  })

  test('a row waiting on the day of the sell-out itself does not block', async () => {
    const s = await twoBuyDays()
    await s.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: A_NEXT })
    expect(await s.addFill(sellOut())).toEqual({ status: 409, body: endsBody(WED, 1, BOOK) })
  })

  test('a sell that needs the buys and ends nothing keeps ib-settle-first', async () => {
    const s = await twoBuyDays()
    const before = s.stored()
    expect(await s.addFill(fillBody('sell', 7, '34', A_NEXT, 'quarter'))).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
  })

  test('a run that fails the books only for an assumed split keeps ib-split-answer-first', async () => {
    const s = await assumedHttp('2026-12-07T15:00:00Z')
    // 10 shares bought, 6 sold; a 1-for-2 reverse split recorded for 12-03 and not answered would leave the run 5 shares: the books fail only for it.
    await s.fill('buy', 10, 1_000_000n, '2026-12-02')
    await s.fill('sell', 6, 600_000n, '2026-12-04')
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 1, denominator: 2 }, [])
    const before = s.stored()
    expect(await s.addFill(fillBody('sell', 1, '60', '2026-12-04'))).toEqual({ status: 422, body: { error: 'ib-split-answer-first' } })
    expect(s.stored()).toEqual(before)
  })

  test('a day not counted yet before the end morning: 422 ib-cycle-end-blocked wait-close, whatever the request accepts', async () => {
    const s = await twoBuyDays()
    // 12-08 sent orders and its close is not stored: its buys are not counted, so the sell-out of 12-09 needs only the two days before it.
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 1)])
    const before = s.stored()
    const refused = blocked('2026-12-10', [{ date: A_NEXT, why: 'wait-close' }])
    const body = fillBody('sell', 10, '34', WED, 'quarter')
    expect(await s.addFill(body)).toEqual(refused)
    expect(await s.addFill({ ...body, acceptCycleEnd: '000000000000' })).toEqual(refused)
    expect(s.stored()).toEqual(before)
  })
})
