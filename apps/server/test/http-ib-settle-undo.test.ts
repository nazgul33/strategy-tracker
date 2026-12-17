import { describe, expect, test } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { acceptEnd } from './ib-accept-end'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { FRI, TUE_AM_ISO, assumedHttp, fillBody } from './ib-assumed-http-fixture'
import { press } from './ib-press-http-fixture'
import { CHATS, undoSetup } from './ib-settle-undo-fixture'

const logRows = (u: Awaited<ReturnType<typeof undoSetup>>) => u.s.f.ib.logs.map((l) => [l.kind, l.tradeDate])

describe('DELETE /api/ib/runs/:id/settles/:settleId', () => {
  test('"Filled as assumed" undone: 200 with the days and the count, the days are assumed again; orders that did not change are not sent', async () => {
    const u = await undoSetup()
    await u.s.req('POST', `/api/ib/runs/${u.s.runId}/resend`, {})
    const sent = u.s.f.sent.length
    expect((await u.s.settle(A_NEXT)).status).toBe(200)
    const row = await u.record()
    expect(await u.undo(row.id)).toEqual({ status: 200, body: { days: [A_DAY, A_NEXT], fills: 1, resent: false, delivered: false } })
    expect(await u.assumedDays()).toEqual([[A_DAY, null], [A_NEXT, null]])
    expect(await u.s.req('GET', `/api/ib/runs/${u.s.runId}`).then((r) => r.body.lastSettle)).toBeNull()
    expect(u.s.f.sent).toHaveLength(sent)
  })

  test('"Edit and book" undone: the orders that its fill had changed are sent again, replacing the earlier ones', async () => {
    const u = await undoSetup()
    await u.s.req('POST', `/api/ib/runs/${u.s.runId}/resend`, {})
    expect((await u.s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])).body.resent).toBe(true)
    const sent = u.s.f.sent.length
    const row = await u.record()
    expect(await u.undo(row.id)).toEqual({ status: 200, body: { days: [A_DAY], fills: 1, resent: true, delivered: true } })
    expect(logRows(u)).toEqual([['morning', A_DAY], ['morning', A_NEXT], ['resend', '2026-12-09'], ['resend', '2026-12-09'], ['resend', '2026-12-09']])
    expect(u.s.f.sent).toHaveLength(sent + CHATS.length)
    for (const m of u.s.f.sent.slice(sent)) expect(m.text.split('\n')[1]).toBe('These replace the orders sent earlier today.')
    expect(await u.s.books().then((b) => b.shares)).toBe(112)
  })

  test('an older record answers 409 ib-settle-not-latest and writes nothing; the newest can be undone, then the older one', async () => {
    const u = await undoSetup()
    expect((await u.s.settle(A_DAY)).status).toBe(200)
    const older = await u.record()
    expect((await u.s.settle(A_NEXT)).status).toBe(200)
    const newest = await u.record()
    const before = u.s.stored()
    expect(await u.undo(older.id)).toEqual({ status: 409, body: { error: 'ib-settle-not-latest' } })
    expect(u.s.stored()).toEqual(before)
    expect((await u.undo(newest.id)).status).toBe(200)
    expect(await u.undo(newest.id)).toEqual({ status: 404, body: { error: 'not found' } })
    expect(await u.undo(older.id)).toMatchObject({ status: 200, body: { days: [A_DAY] } })
  })

  test('a typed fill, a correction or a confirmed screenshot fill written after it: 409 ib-settle-has-later; allowed again once the typed fill is deleted', async () => {
    const u = await undoSetup()
    await u.s.settle(A_DAY)
    const row = await u.record()
    const before = u.s.stored()
    const later = { status: 409, body: { error: 'ib-settle-has-later' } }

    const typed = (await u.s.addFill(fillBody('buy', 1, '31', '2026-12-09'))).body.id
    expect(typed).toBeGreaterThan(row.fillHighId)
    expect(await u.undo(row.id)).toEqual(later)
    expect((await u.s.deleteFill(typed)).status).toBe(204)
    expect(u.s.stored().fills).toEqual(before.fills)
    // A deleted write no longer blocks, though its id was used.
    expect(await u.s.req('GET', `/api/ib/runs/${u.s.runId}`).then((r) => r.body.lastSettle)).toMatchObject({ undoable: true, blockedBy: null })

    const correction = await u.s.f.repos.ibCorrectionRepo.insert({
      runId: u.s.runId, kind: 'cash', effectiveOn: A_START, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: 100, note: null,
    })
    expect(await u.undo(row.id)).toEqual(later)
    await u.s.f.repos.ibCorrectionRepo.deleteById(u.s.runId, correction)

    const pid = await u.s.pending({ filledOn: A_NEXT, shares: 12, price: 320_000n })
    const confirmed = await press(u.s).bookRow(pid)
    expect(confirmed.body.days[0]).toMatchObject({ status: 'done', booked: 1 })
    expect(await u.undo(row.id)).toEqual(later)
    const booked = u.s.f.ib.fills.filter((f) => f.source === 'capture').at(-1)!
    expect((await u.s.deleteFill(booked.id)).status).toBe(204)

    expect(await u.undo(row.id)).toMatchObject({ status: 200, body: { days: [A_DAY], fills: 1 } })
  })

  test('another run\'s record, an unknown id and a malformed id answer 404', async () => {
    const u = await undoSetup()
    await u.s.settle(A_DAY)
    const row = await u.record()
    const other = await assumedHttp()
    const mine = u.s.stored()
    expect(await other.req('DELETE', `/api/ib/runs/${other.runId}/settles/${row.id}`)).toEqual({ status: 404, body: { error: 'not found' } })
    expect(await u.undo(999_999)).toEqual({ status: 404, body: { error: 'not found' } })
    expect(await u.s.req('DELETE', `/api/ib/runs/${u.s.runId}/settles/abc`)).toEqual({ status: 404, body: { error: 'not found' } })
    expect(await u.s.req('DELETE', '/api/ib/runs/999999/settles/1')).toEqual({ status: 404, body: { error: 'not found' } })
    expect(u.s.stored()).toEqual(mine)
  })
})

describe('a settle that ended its cycle', () => {
  test('is never undoable: ib-cycle-closed once the next cycle is open', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
    await s.close(A_DAY, 345_000n, 350_000n)
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 340_000n, 2)])
    await s.close(A_NEXT, 330_000n)
    expect((await acceptEnd((a) => s.settle(A_NEXT, a))).status).toBe(200)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    const row = s.f.ib.settles.at(-1)!
    expect(row.endedCycle).toBe(true)
    const before = s.stored()
    const undo = await s.req('DELETE', `/api/ib/runs/${s.runId}/settles/${row.id}`)
    expect(undo).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    expect(s.stored()).toEqual(before)
    expect((await s.detail()).lastSettle).toBeNull()
  })

  test('with no funds for a next cycle the cycle stays the latest: the detail shows blockedBy ended-cycle and the Undo is refused', async () => {
    const s = await assumedHttp(TUE_AM_ISO)
    // 3 shares at $3,333.30 take all but 10 cents of the $10,000 pool; their sale at $0.0005 leaves too little for a next cycle.
    await s.fill('buy', 3, 33_333_000n, A_START)
    await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 3)])
    await s.close(A_DAY, 5n)
    expect((await acceptEnd((a) => s.settle(A_DAY, a))).status).toBe(200)
    expect(s.f.ib.cycles).toHaveLength(1)
    const row = s.f.ib.settles.at(-1)!
    expect(row.endedCycle).toBe(true)
    expect((await s.detail()).lastSettle).toMatchObject({ id: row.id, how: 'assumed', days: [A_DAY], undoable: false, blockedBy: 'ended-cycle' })
    const before = s.stored()
    expect(await s.req('DELETE', `/api/ib/runs/${s.runId}/settles/${row.id}`)).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    expect(s.stored()).toEqual(before)
  })

  test('an older settle of a cycle that a later write ended: ib-cycle-closed, not ib-settle-not-latest', async () => {
    const s = await assumedHttp(TUE_AM_ISO)
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(FRI, [order('buy', 'loc', 'main', 340_000n, 1)])
    await s.close(FRI, 345_000n)
    expect((await s.settle(FRI)).status).toBe(200)
    const older = s.f.ib.settles.at(-1)!
    const cycleId = s.f.ib.cycles[0]!.id
    await s.f.repos.ibSettledDayRepo.settle(s.runId, { cycleId, how: 'close', endedCycle: true }, [], [])
    expect(await s.req('DELETE', `/api/ib/runs/${s.runId}/settles/${older.id}`)).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
  })
})

describe('an Undo never ends a cycle', () => {
  const refused = { status: 422, body: { error: 'ib-undo-ends-cycle' } }
  const THU = '2026-12-10'

  /**
   * "Filled as assumed" through Monday, a sale of 10 typed, "Edit and book" Tuesday with a buy of 50, and the sale edited to 112: it rests on
   * the 50 shares that the last settle bought. The edit keeps the sale's id, so it is no later entry.
   */
  async function saleResting(sale: { filledOn: string; orderKind?: 'take-profit'; shares: number }) {
    const u = await undoSetup()
    expect((await u.s.settle(A_DAY)).status).toBe(200)
    const body = (shares: number) => fillBody('sell', shares, '33', sale.filledOn, sale.orderKind)
    const id = (await u.s.addFill(body(10))).body.id as number
    expect((await u.s.settleByHand(A_NEXT, [{ side: 'buy', shares: 50, price: '31', orderKind: 'main' }])).status).toBe(201)
    return { u, id, body, settle: await u.record() }
  }

  test('the Undo of a settle whose fills a changed older fill rests on is refused with ib-undo-ends-cycle, nothing is written, and no cycle opens', async () => {
    const { u, id, body, settle } = await saleResting({ filledOn: '2026-12-09', shares: 10 })
    expect((await u.s.editFill(id, body(112))).status).toBe(204)
    expect((await u.s.detail()).lastSettle).toMatchObject({ id: settle.id, undoable: false, blockedBy: 'ends-cycle' })
    const before = u.s.stored()
    expect(await u.undo(settle.id)).toEqual(refused)
    expect(u.s.stored()).toEqual(before)
    u.s.setNow('2026-12-10T15:00:00Z')
    expect((await u.s.detail()).cycle.seq).toBe(1)
    await ensureCycle(await u.run(), u.s.f.repos, THU)
    expect(u.s.f.ib.cycles.map((c) => c.seq)).toEqual([1])
  })

  test('the same with the sale dated before the order day: the Undo would open the next cycle itself, and is refused', async () => {
    const { u, id, body, settle } = await saleResting({ filledOn: A_NEXT, orderKind: 'take-profit', shares: 10 })
    expect((await u.s.editFill(id, body(112))).status).toBe(204)
    const before = u.s.stored()
    expect(await u.undo(settle.id)).toEqual(refused)
    expect(u.s.stored()).toEqual(before)
    expect(u.s.f.ib.cycles.map((c) => c.seq)).toEqual([1])
  })

  test('once the sale is edited back, the Undo is allowed', async () => {
    const { u, id, body, settle } = await saleResting({ filledOn: '2026-12-09', shares: 10 })
    expect((await u.s.editFill(id, body(112))).status).toBe(204)
    expect(await u.undo(settle.id)).toEqual(refused)
    expect((await u.s.editFill(id, body(10))).status).toBe(204)
    expect(await u.undo(settle.id)).toMatchObject({ status: 200, body: { days: [A_NEXT], fills: 1 } })
    expect(u.s.f.ib.cycles.map((c) => c.seq)).toEqual([1])
  })
})
