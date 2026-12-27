import { describe, expect, test } from 'bun:test'
import { editIbFill } from '../src/domain/ib/booking'
import { loadIbDetail } from '../src/domain/ib/runs'
import { settleAsAssumed, settleByHand } from '../src/domain/ib/settle'
import { lastSettleView, undoIbSettle } from '../src/domain/ib/settle-undo'
import { A_DAY, A_NEXT, A_START } from './ib-assumed-fixture'
import { fillBody } from './ib-assumed-http-fixture'
import { undoSetup } from './ib-settle-undo-fixture'

const BOTH = [[A_DAY, null], [A_NEXT, null]]
const BOOKS_CODES = ['ib-negative-shares', 'ib-negative-cash', 'ib-fill-after-cycle-end']

/** A sale of `sold` typed (dated `filledOn`), "Edit and book" with a buy of 50, then the sale edited to `edited`: it rests on the 50 shares. */
async function saleResting(filledOn: string, edited: number | null, orderKind?: 'take-profit') {
  const u = await undoSetup()
  expect((await u.s.settle(A_DAY)).status).toBe(200)
  const id = (await u.s.addFill(fillBody('sell', 10, '33', filledOn, orderKind))).body.id as number
  expect((await u.s.settleByHand(A_NEXT, [{ side: 'buy', shares: 50, price: '31', orderKind: 'main' }])).status).toBe(201)
  if (edited !== null) expect((await u.s.editFill(id, fillBody('sell', edited, '33', filledOn, orderKind))).status).toBe(204)
  return { u, record: await u.record() }
}

const blockedBy = async (u: Awaited<ReturnType<typeof undoSetup>>) => (await u.s.detail()).lastSettle?.blockedBy

describe('undoIbSettle', () => {
  test('"Filled as assumed" undone: its fills and marks are gone, the days are assumed again, the record is gone, no figure moved', async () => {
    const u = await undoSetup()
    const booksBefore = await u.s.books()
    const done = await settleAsAssumed(await u.run(), A_NEXT, u.deps)
    expect(await u.assumedDays()).toEqual([])
    const row = await u.record()
    expect(row).toMatchObject({ how: 'assumed', endedCycle: false, fillIds: done.fillIds })
    expect(await undoIbSettle(await u.run(), row.id, u.deps)).toEqual({ days: [A_DAY, A_NEXT], fills: 1 })
    expect(u.s.f.ib.fills.map((f) => f.source)).toEqual(['manual'])
    expect(u.s.f.ib.settled).toEqual([])
    expect(u.s.f.ib.settles).toEqual([])
    expect(await u.assumedDays()).toEqual(BOTH)
    expect(await u.s.books()).toEqual(booksBefore)
  })

  test('"Edit and book" undone the same way: the typed fill is gone and the day is assumed again', async () => {
    const u = await undoSetup()
    const ids = await settleByHand(await u.run(), A_DAY, { fills: [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }] }, u.deps)
    expect(await u.assumedDays()).toEqual([[A_NEXT, null]])
    const row = await u.record()
    expect(row).toMatchObject({ how: 'manual', fillIds: ids })
    expect(await undoIbSettle(await u.run(), row.id, u.deps)).toEqual({ days: [A_DAY], fills: 1 })
    expect(u.s.f.ib.fills.map((f) => f.source)).toEqual(['manual'])
    expect(u.s.f.ib.settled).toEqual([])
    expect(await u.assumedDays()).toEqual(BOTH)
  })

  test('a settle\'s fill edited before the undo: the undo removes it as it stands, and the count is the count now', async () => {
    const u = await undoSetup()
    const lines = [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }, { side: 'buy', shares: 3, price: '30.5', orderKind: 'average' }]
    const [first, second] = await settleByHand(await u.run(), A_DAY, { fills: lines }, u.deps)
    await editIbFill(await u.run(), first!, fillBody('buy', 4, '31', A_DAY, 'main'), u.deps)
    expect(u.s.f.ib.fills.find((f) => f.id === first)).toMatchObject({ shares: 4, source: 'manual' })
    const row = await u.record()
    expect(row).toMatchObject({ fillCount: 2, fillIds: [first, second] })
    expect(await undoIbSettle(await u.run(), row.id, u.deps)).toEqual({ days: [A_DAY], fills: 2 })
    expect(u.s.f.ib.fills.map((f) => f.shares)).toEqual([100])
  })

  test('a fill of the settle deleted before the undo is not counted; the Undo still goes ahead', async () => {
    const u = await undoSetup()
    const lines = [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }, { side: 'buy', shares: 3, price: '30.5', orderKind: 'average' }]
    const [, second] = await settleByHand(await u.run(), A_DAY, { fills: lines }, u.deps)
    expect((await u.s.deleteFill(second!)).status).toBe(204)
    const row = await u.record()
    expect(row.fillCount).toBe(1)
    expect(await undoIbSettle(await u.run(), row.id, u.deps)).toEqual({ days: [A_DAY], fills: 1 })
    expect(u.s.f.ib.fills.map((f) => f.shares)).toEqual([100])
  })

  test('a close record is never undoable, and nothing is deleted', async () => {
    const u = await undoSetup()
    const cycleId = u.s.f.ib.cycles[0]!.id
    const { settleId } = await u.s.f.repos.ibSettledDayRepo.settle(u.s.runId, { cycleId, how: 'close', endedCycle: true }, [{ tradeDate: A_DAY, how: 'assumed' }], [])
    const before = u.s.stored()
    await expect(undoIbSettle(await u.run(), settleId!, u.deps)).rejects.toMatchObject({ kind: 'ib-cycle-closed' })
    expect(u.s.stored()).toEqual(before)
    const parts = await u.s.partsAt('2026-12-09')
    expect(lastSettleView(parts, await u.record(), parts.assumeBefore)).toMatchObject({ how: 'close', undoable: false, blockedBy: 'ended-cycle' })
  })
})

describe('lastSettle on the run detail', () => {
  test('null without a record; undoable with blockedBy null; later-entry after a typed fill; the days, the count and the instant', async () => {
    const u = await undoSetup()
    expect((await loadIbDetail(await u.run(), u.deps)).lastSettle).toBeNull()
    await settleAsAssumed(await u.run(), A_NEXT, u.deps)
    const row = await u.record()
    const view = (await loadIbDetail(await u.run(), u.deps)).lastSettle
    expect(view).toEqual({ id: row.id, how: 'assumed', days: [A_DAY, A_NEXT], fills: 1, at: new Date(row.at).toISOString(), undoable: true, blockedBy: null })
    expect(view!.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect((await u.s.addFill({ side: 'buy', shares: 1, price: '31', fee: '0', filledOn: '2026-12-09' })).status).toBe(201)
    expect((await loadIbDetail(await u.run(), u.deps)).lastSettle).toMatchObject({ id: row.id, undoable: false, blockedBy: 'later-entry' })
  })

  test('a correction written after the settle blocks it too; the days of an older record are not its own', async () => {
    const u = await undoSetup()
    await settleAsAssumed(await u.run(), A_DAY, u.deps)
    await settleAsAssumed(await u.run(), A_NEXT, u.deps)
    const newest = await u.record()
    const before = await u.s.partsAt('2026-12-09')
    expect(lastSettleView(before, newest, before.assumeBefore)).toMatchObject({ days: [A_NEXT], fills: 0, undoable: true })
    await u.s.f.repos.ibCorrectionRepo.insert({
      runId: u.s.runId, kind: 'cash', effectiveOn: A_START, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: 100, note: null,
    })
    const after = await u.s.partsAt('2026-12-09')
    expect(lastSettleView(after, newest, after.assumeBefore)).toMatchObject({ undoable: false, blockedBy: 'later-entry' })
  })
})

describe('the run detail predicts the Undo\'s two refusals', () => {
  test('a changed older fill rests on the settle\'s fills and the cycle would end: blockedBy ends-cycle, exactly when the press answers ib-undo-ends-cycle; once the sale is edited back it is null and the Undo goes through', async () => {
    const { u, record } = await saleResting('2026-12-09', 112)
    expect((await u.s.detail()).lastSettle).toMatchObject({ id: record.id, undoable: false, blockedBy: 'ends-cycle' })
    expect(await u.undo(record.id)).toEqual({ status: 422, body: { error: 'ib-undo-ends-cycle' } })

    const id = u.s.f.ib.fills.find((f) => f.side === 'sell')!.id
    expect((await u.s.editFill(id, fillBody('sell', 10, '33', '2026-12-09'))).status).toBe(204)
    expect(await blockedBy(u)).toBeNull()
    expect(await u.undo(record.id)).toMatchObject({ status: 200, body: { days: [A_NEXT], fills: 1 } })
    expect(u.s.f.ib.cycles.map((c) => c.seq)).toEqual([1])
  })

  test('the same with the sale dated before the order day', async () => {
    const { u, record } = await saleResting(A_NEXT, 112, 'take-profit')
    expect(await blockedBy(u)).toBe('ends-cycle')
    expect(await u.undo(record.id)).toEqual({ status: 422, body: { error: 'ib-undo-ends-cycle' } })
  })

  test('the books check judges the entries without the settle: an older sale that came to rest on its fills refuses the Undo with the check\'s own code, and blockedBy is books', async () => {
    const u = await undoSetup()
    const sale = (await u.s.addFill(fillBody('sell', 10, '33', A_NEXT))).body.id
    await settleByHand(await u.run(), A_DAY, { fills: [{ side: 'buy', shares: 50, price: '31', orderKind: 'main' }] }, u.deps)
    expect((await u.s.editFill(sale, fillBody('sell', 140, '33', A_NEXT))).status).toBe(204)
    const record = await u.record()
    expect((await u.s.detail()).lastSettle).toMatchObject({ id: record.id, undoable: false, blockedBy: 'books' })
    const before = u.s.stored()
    const answer = await u.undo(record.id)
    expect(answer.status).toBe(422)
    expect(BOOKS_CODES).toContain(answer.body.error)
    expect(u.s.stored()).toEqual(before)
  })

  test('nothing refuses: blockedBy null, undoable, and the press undoes it', async () => {
    const { u, record } = await saleResting('2026-12-09', null)
    expect((await u.s.detail()).lastSettle).toMatchObject({ id: record.id, undoable: true, blockedBy: null })
    expect((await u.undo(record.id)).status).toBe(200)
  })

  test('a later entry still comes first', async () => {
    const { u } = await saleResting('2026-12-09', 112)
    expect((await u.s.addFill(fillBody('buy', 1, '31', '2026-12-09'))).status).toBe(201)
    expect(await blockedBy(u)).toBe('later-entry')
  })
})
