import { describe, expect, it } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { confirmIbPending } from '../src/domain/ib/pending'
import { acceptEnd } from './ib-accept-end'
import { A_DAY, A_NEXT, DAY_ORDERS, order } from './ib-assumed-fixture'
import { assumedHttp, fillBody } from './ib-assumed-http-fixture'
import { post } from './ib-corrections-fixture'
import { failOpenOnce, failReadAfter, logged } from './ib-end-write-fixture'
import { ibSetup, newIbRun } from './ib-http-fixture'
import { confirmSetup, seenOf, threeDays, WED } from './ib-pending-confirm-fixture'
import { enter, position, take, THREE_FOR_TWO } from './ib-owner-split-fixture'
import { L, pressTools } from './ib-confirm-checked-fixture'

const THU = '2026-12-03'
const FRI = '2026-12-04'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)

/** Writes that end no cycle: the step after the commit throws once, the answer is the write's own and one line is logged. */
describe('a stored write that ends no cycle never answers 500 either', () => {
  it('deleting a fill: 204 and logged', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n)
    const typed = await s.addFill(fillBody('buy', 1, '31', A_DAY, 'main'))
    expect(typed.status).toBe(201)
    const failing = failReadAfter(s, [[s.f.repos.ibFillRepo, 'deleteById']])
    const { res, lines } = await logged(() => s.deleteFill(typed.body.id), s.runId)
    expect(res.status).toBe(204)
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect(s.f.ib.fills.find((f) => f.id === typed.body.id)).toBeUndefined()
    expect((await s.req('GET', `/api/ib/runs/${s.runId}/cycles`)).status).toBe(200)
  })

  it('taking back the answer to a split: 204 and logged', async () => {
    const { s, id } = await position()
    const corrId = (await enter(s, id, THREE_FOR_TWO)).body.id
    const failing = failReadAfter(s, [[s.f.repos.ibCorrectionRepo, 'deleteById']])
    const { res, lines } = await logged(() => take(s, id, corrId), id)
    expect(res).toEqual({ status: 204, body: null })
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect(s.f.ib.corrections).toEqual([])
    expect((await s.req('GET', `/api/ib/runs/${id}/cycles`)).status).toBe(200)
  })

  it('a "no split" that stores no row and only releases the hold: 201 and logged', async () => {
    const s = await ibSetup('2026-12-07T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    const day = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => ({ side, shares, price, fee: '0', filledOn })
    await s.req('POST', `/api/ib/runs/${id}/fills`, day('buy', 9, '110', '2026-12-07'))
    s.setNow('2026-12-08T15:00:00Z')
    await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...day('sell', 9, '120', '2026-12-08'), ...a }))
    s.setNow('2026-12-09T15:00:00Z')
    await s.req('POST', `/api/ib/runs/${id}/fills`, day('buy', 1, '100', '2026-12-09'))
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
    await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
    await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: '2026-12-09', toDate: null, reason: 'split-suspected' })
    const failing = failReadAfter(s, [[s.f.repos.ibHoldRepo, 'closeOpen']])
    const { res, lines } = await logged(() => post(s, id, { kind: 'none', effectiveOn: '2026-12-08' }), id)
    expect(res).toEqual({ status: 201, body: { id: null } })
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect(s.f.ib.corrections).toEqual([])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
  })

  it('a screenshot row confirmed: the fill id is answered and logged', async () => {
    const t = await threeDays()
    const pid = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const failing = failReadAfter(t, [[t.f.repos.ibPendingRepo, 'confirm']])
    const { res: fillId, lines } = await logged(async () => confirmIbPending(t.run, pid, t.deps, await seenOf(t, pid)), t.runId)
    expect(fillId).toBeGreaterThan(0)
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect((await t.f.repos.ibPendingRepo.get(t.runId, pid))!.status).toBe('confirmed')
  })

  it('the press: the day is booked, counted and logged', async () => {
    const t = await confirmSetup()
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 310_200n)
    await t.fill('buy', 100, 315_000n, '2026-12-01')
    const pid = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const p = pressTools(t)
    const body = await p.bodyOf({ [A_DAY]: { take: [L(pid)] } })
    const failing = failReadAfter(t, [[t.f.repos.ibPendingRepo, 'writeDay']])
    const { res, lines } = await logged(() => p.pressBody(body), t.runId)
    expect(res).toMatchObject({ days: [{ day: A_DAY, status: 'done', booked: 1 }], ask: null })
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect((await t.f.repos.ibPendingRepo.get(t.runId, pid))!.status).toBe('confirmed')
  })
})

/** A press that sells the cycle out: its closing is stored, and the next cycle opens on the next read. */
describe('a press that ends the cycle', () => {
  it('answers its result with the end booked and logs the failed open; the next read opens cycle 2', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 315_000n, '2026-12-01')
    await t.sent(THU, [BUY_2])
    await t.close(THU, 310_000n)
    await t.sent(FRI, [order('buy', 'loc', 'main', 290_000n, 2)])
    await t.close(FRI, 310_000n)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
    await t.close(A_DAY, 310_000n)
    await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 12)])
    await t.close(A_NEXT, 340_000n)
    const buy = await t.pending({ side: 'buy', shares: 2, price: 310_000n, filledOn: THU, orderPrice: 320_000n })
    const sell = await t.pending({ side: 'sell', shares: 12, price: 340_000n, filledOn: A_NEXT }, false)
    const p = pressTools(t)
    const ticks = { [THU]: { take: [L(buy)] }, [A_NEXT]: { take: [L(sell)] } }
    const asked = (await p.press(ticks)).ask!
    if (asked.kind !== 'cycle-end') throw new Error('not a cycle-end ask')
    const failing = failOpenOnce(t)
    const body = await p.bodyOf({ [A_NEXT]: { take: [L(sell)] } }, { day: A_NEXT, acceptCycleEnd: asked.token })
    const { res, lines } = await logged(() => p.pressBody(body), t.runId)
    expect(res).toMatchObject({ days: [{ day: A_NEXT, status: 'done', booked: 1 }], ask: null })
    expect([failing.thrown(), lines]).toEqual([1, 1])
    expect((await t.f.repos.ibPendingRepo.get(t.runId, sell))!.status).toBe('confirmed')
    expect(t.f.ib.cycles).toHaveLength(1)
    expect(t.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true }])
    await ensureCycle(t.run, t.f.repos, WED)
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })
})
